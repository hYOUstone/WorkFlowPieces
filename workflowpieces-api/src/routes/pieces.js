import {basename,join} from 'node:path';
import {Router} from 'express';
import {z} from 'zod';
import {pool,query} from '../db.js';
import {requireAuth,requireAdmin} from '../middleware/auth.js';
import {maxPieceImages,receivePieceFiles,removePieceFile,storePieceFile,uploadDirectory} from '../utils/piece-files.js';
const router=Router();router.use(requireAuth);
const bigintId=z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value=>value.length<19||value<='9223372036854775807');
const tagIds=z.array(bigintId).refine(ids=>new Set(ids).size===ids.length,{message:'Tagi nie mogą się powtarzać.'});
const schema=z.object({nazwa:z.string().trim().min(1),kawalek:z.string().max(100000).nullable().optional(),aktywny:z.boolean().optional(),category_id:bigintId,tag_ids:tagIds.optional()}).strict();
const editSchema=schema.partial().extend({usun_obrazy:z.array(bigintId).max(maxPieceImages).optional(),usun_film:z.boolean().optional()});
const idOf=req=>{const p=z.coerce.number().int().positive().safeParse(req.params.id);return p.success?p.data:null;};
const fileMetadataSql="jsonb_build_object('id',f.id::text,'path',f.path,'nazwa',f.nazwa,'mime_type',f.mime_type)";
const pieceFilesSql=pieceId=>`(
 SELECT jsonb_build_object(
  'obrazy', COALESCE(jsonb_agg(${fileMetadataSql} ORDER BY f.id) FILTER (WHERE f.rodzaj='obraz'),'[]'::jsonb),
  'film', (jsonb_agg(${fileMetadataSql}) FILTER (WHERE f.rodzaj='film'))->0
 )
 FROM files f WHERE f.piece_id=${pieceId}
)`;
const pieceTagsSql=pieceId=>`(
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id::text,'nazwa',t.nazwa) ORDER BY t.nazwa,t.id),'[]'::jsonb)
 FROM piece_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.piece_id=${pieceId}
)`;

async function getMaxNameLength(){
 const {rows:[column]}=await query(`
  SELECT c.character_maximum_length AS max_length
  FROM information_schema.columns c
  JOIN pg_catalog.pg_namespace n ON n.nspname=c.table_schema
  JOIN pg_catalog.pg_class t ON t.relnamespace=n.oid AND t.relname=c.table_name
  WHERE t.oid='pieces'::regclass AND c.column_name='nazwa'
 `);
 if(!Number.isInteger(column?.max_length)||column.max_length<1)throw new Error('Nie można ustalić limitu długości nazwy kawałka.');
 return column.max_length;
}

router.get('/',async(req,res,next)=>{try{
 const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit)||20));
 const args=[];const filters=[];
 if(req.query.aktywny!==undefined){if(!['true','false'].includes(String(req.query.aktywny)))return res.status(400).json({error:'aktywny musi być true lub false'});args.push(req.query.aktywny==='true');filters.push(`p.aktywny=$${args.length}`);}
 const {category_id,nazwa,tag_ids}=req.query;
 if(category_id!==undefined){
  if(!bigintId.safeParse(category_id).success)return res.status(400).json({error:'Nieprawidłowe ID kategorii.'});
  args.push(category_id);filters.push(`p.category_id=$${args.length}`);
 }
 if(nazwa!==undefined){
  if(typeof nazwa!=='string'||nazwa.includes('\0'))return res.status(400).json({error:'nazwa musi być pojedynczym tekstem bez znaków NUL.'});
  const name=nazwa.trim();
  if(name){
   args.push(name);
   filters.push(`strpos(lower(p.nazwa),lower($${args.length}))>0`);
  }
 }
 if(tag_ids!==undefined){
  if(typeof tag_ids!=='string')return res.status(400).json({error:'Nieprawidłowe identyfikatory tagów.'});
  const parsed=tagIds.safeParse(tag_ids.split(','));
  if(!parsed.success||!parsed.data.length)return res.status(400).json({error:'Nieprawidłowe identyfikatory tagów.'});
  args.push(parsed.data);
  filters.push(`NOT EXISTS (SELECT 1 FROM unnest($${args.length}::bigint[]) AS selected(tag_id) WHERE NOT EXISTS (SELECT 1 FROM piece_tags pt WHERE pt.piece_id=p.id AND pt.tag_id=selected.tag_id))`);
 }
 const where=filters.length?'WHERE '+filters.join(' AND '):'';
 const count=await query(`SELECT COUNT(*)::int AS total FROM pieces p ${where}`,args);
 const result=await query(`SELECT p.*,c.nazwa AS kategoria,${pieceFilesSql('p.id')} AS pliki,${pieceTagsSql('p.id')} AS tagi,u.username AS modyfikujacy_login FROM pieces p JOIN users u ON u.id=p.uzytkownik_modyfikujacy JOIN categories c ON c.id=p.category_id ${where} ORDER BY p.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,limit,(page-1)*limit]);
 res.json({data:result.rows,page,limit,total:count.rows[0].total,maxNameLength:await getMaxNameLength()});
 }catch(e){next(e);}});
router.get('/:id',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {rows}=await query(`SELECT p.*,${pieceFilesSql('p.id')} AS pliki,${pieceTagsSql('p.id')} AS tagi FROM pieces p WHERE p.id=$1`,[id]);
 if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);
 }catch(e){next(e);}});

async function savePiece(req,uploads){
 const editing=req.method!=='POST';
 const id=editing?idOf(req):null;
 if(editing&&!id)return {status:400,error:'Nieprawidłowe ID'};
 const multipart=req.is('multipart/form-data');
 const fields=multipart?{...req.body}:req.body;
 if(multipart){
  for(const field of ['aktywny','usun_film']){
   if(fields[field]==='true'||fields[field]==='false')fields[field]=fields[field]==='true';
  }
  if(typeof fields.usun_obrazy==='string')fields.usun_obrazy=[fields.usun_obrazy];
  if(fields.tag_ids!==undefined){
   if(typeof fields.tag_ids!=='string')return {status:400,error:'tag_ids musi być tablicą JSON.'};
   try{fields.tag_ids=JSON.parse(fields.tag_ids);}
   catch(e){if(e instanceof SyntaxError)return {status:400,error:'tag_ids musi być tablicą JSON.'};throw e;}
  }
 }
 const parsed=(editing?editSchema:schema).safeParse(fields);
 if(!parsed.success)return {status:400,error:parsed.error.flatten()};
 if(parsed.data.nazwa!==undefined){
  const maxNameLength=await getMaxNameLength();
  if([...parsed.data.nazwa].length>maxNameLength){
   return {status:400,error:{formErrors:[],fieldErrors:{nazwa:[`Nazwa może mieć maksymalnie ${maxNameLength} znaków.`]}}};
  }
 }
 if(editing&&!uploads.length&&!Object.keys(parsed.data).length)return {status:400,error:'Nie podano zmian.'};
 const replacesFilm=uploads.some(upload=>upload.fieldname==='film');
 const newImageCount=uploads.length-Number(replacesFilm);
 if(replacesFilm&&parsed.data.usun_film)return {status:400,error:'Nie można jednocześnie podmienić i usunąć filmu.'};

 const client=await pool.connect();
 let committed=false;
 try{
  await client.query('BEGIN');
  const previous=editing?(await client.query('SELECT * FROM pieces WHERE id=$1 FOR UPDATE',[id])).rows[0]:null;
  if(editing&&!previous)return {status:404,error:'Nie znaleziono'};
  const oldFiles=editing?(await client.query(`SELECT ${pieceFilesSql('$1')} AS pliki`,[id])).rows[0].pliki:{obrazy:[],film:null};
  const oldTags=editing?(await client.query(`SELECT ${pieceTagsSql('$1')} AS tagi`,[id])).rows[0].tagi:[];
  const {nazwa,kawalek,aktywny=true,category_id}={...previous,...parsed.data};
  const category=await client.query('SELECT id FROM categories WHERE id=$1 FOR KEY SHARE',[category_id]);
  if(!category.rowCount)return {status:400,error:'Wybrana kategoria nie istnieje.'};
  if(parsed.data.tag_ids?.length){
   const found=await client.query('SELECT id FROM tags WHERE id=ANY($1::bigint[]) ORDER BY id FOR KEY SHARE',[parsed.data.tag_ids]);
   if(found.rowCount!==parsed.data.tag_ids.length)return {status:400,error:'Co najmniej jeden wybrany tag nie istnieje.'};
  }
  const removeImages=new Set(parsed.data.usun_obrazy);
  const obsolete=oldFiles.obrazy.filter(plik=>removeImages.has(plik.id));
  if(obsolete.length!==removeImages.size)return {status:400,error:'Co najmniej jeden obraz do usunięcia nie należy do tego kawałka.'};
  const pliki={
   obrazy:oldFiles.obrazy.filter(plik=>!removeImages.has(plik.id)),
   film:replacesFilm||parsed.data.usun_film?null:oldFiles.film
  };
  if(oldFiles.film&&!pliki.film)obsolete.push(oldFiles.film);
  if(pliki.obrazy.length+newImageCount>maxPieceImages){
   return {status:400,error:`Jeden kawałek może mieć maksymalnie ${maxPieceImages} obrazów.`};
  }
  if(!kawalek&&!pliki.obrazy.length&&!pliki.film&&!uploads.length)return {status:400,error:'Wpisz treść lub dołącz co najmniej jeden plik.'};

  const values=[nazwa,kawalek||null,aktywny,req.user.id,category_id];
  const {rows:[piece]}=editing
   ? await client.query('UPDATE pieces SET nazwa=$1,kawalek=$2,aktywny=$3,uzytkownik_modyfikujacy=$4,category_id=$5,data_modyfikacji=NOW() WHERE id=$6 RETURNING *',[...values,id])
   : await client.query('INSERT INTO pieces(nazwa,kawalek,aktywny,uzytkownik_modyfikujacy,category_id) VALUES($1,$2,$3,$4,$5) RETURNING *',values);
  if(parsed.data.tag_ids!==undefined){
   await client.query('DELETE FROM piece_tags WHERE piece_id=$1',[piece.id]);
   if(parsed.data.tag_ids.length)await client.query('INSERT INTO piece_tags(piece_id,tag_id) SELECT $1,id FROM unnest($2::bigint[]) AS id',[piece.id,parsed.data.tag_ids]);
  }
  const tagi=parsed.data.tag_ids===undefined?oldTags:(await client.query(`SELECT ${pieceTagsSql('$1')} AS tagi`,[piece.id])).rows[0].tagi;
  if(obsolete.length){
   await client.query('DELETE FROM files WHERE piece_id=$1 AND id=ANY($2::bigint[])',[piece.id,obsolete.map(plik=>plik.id)]);
  }
  for(const upload of uploads){
   const plik=await storePieceFile(upload);
   if(!plik){
    const error=upload.fieldname==='obraz'?'Wybierz obraz w formacie JPG, PNG, GIF lub WebP.':'Wybierz film w formacie MP4 lub WebM.';
    return {status:400,error};
   }
   const {rows:[{id:attachmentId}]}=await client.query(
    'INSERT INTO files(piece_id,path,nazwa,mime_type) VALUES($1,$2,$3,$4) RETURNING id::text',
    [piece.id,plik.path,plik.nazwa,plik.mime_type]
   );
   const saved={...plik,id:attachmentId};
   if(upload.fieldname==='obraz')pliki.obrazy.push(saved);
   else pliki.film=saved;
  }
  if(editing){
   await client.query('INSERT INTO piece_history(piece_id,changed_by,action,previous_value) VALUES($1,$2,$3,$4)',[id,req.user.id,'UPDATE',JSON.stringify({...previous,pliki:oldFiles,tagi:oldTags})]);
  }
  await client.query('COMMIT');
  committed=true;
  return {status:editing?200:201,piece:{...piece,pliki,tagi},obsolete};
 }finally{
  try{
   if(!committed)await client.query('ROLLBACK');
  }finally{
   client.release();
  }
 }
}

async function save(req,res,next){
 const uploads=Object.values(req.files??{}).flat();
 let result;
 try{
  try{
   result=await savePiece(req,uploads);
  }finally{
   if(!result?.piece)await Promise.all(uploads.map(upload=>removePieceFile(upload.path)));
  }
  if(result.error)return res.status(result.status).json({error:result.error});
  await Promise.all(result.obsolete.map(plik=>removePieceFile(join(uploadDirectory,plik.path))));
  res.status(result.status).json(result.piece);
 }catch(e){next(e);}
}

router.post('/',receivePieceFiles,save);
router.patch('/:id',receivePieceFiles,save);router.put('/:id',receivePieceFiles,save);
router.get('/:id/file/:plikId',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {plikId}=req.params;
 const byKind=plikId==='obraz'||plikId==='film';
 if(!byKind&&!bigintId.safeParse(plikId).success)return res.status(400).json({error:'Nieprawidłowy identyfikator pliku.'});
 const {rows:[plik]}=await query(`SELECT path,nazwa,mime_type FROM files WHERE piece_id=$1 AND ${byKind?'rodzaj':'id'}=$2 ORDER BY id LIMIT 1`,[id,plikId]);
 if(!plik)return res.status(404).json({error:'Kawałek nie ma pliku.'});
 res.attachment(plik.nazwa).type(plik.mime_type).set('Cache-Control','private, no-store');
 res.sendFile(plik.path,{root:uploadDirectory,cacheControl:false},(error)=>{
  if(!error||error.code==='ECONNABORTED')return;
  if(!res.headersSent){
   res.removeHeader('Content-Disposition');
   res.removeHeader('Content-Type');
   if(error.code==='ENOENT')return res.status(404).json({error:'Nie znaleziono pliku na dysku.'});
  }
  next(error);
 });
 }catch(e){next(e);}});
router.delete('/:id',async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('UPDATE pieces SET aktywny=FALSE,data_modyfikacji=NOW(),uzytkownik_modyfikujacy=$2 WHERE id=$1 RETURNING *',[id,req.user.id]);if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);}catch(e){next(e);}});

async function deletePiece(id){
 const client=await pool.connect();
 let committed=false;
 try{
  await client.query('BEGIN');
  const {rowCount}=await client.query('SELECT id FROM pieces WHERE id=$1 FOR UPDATE',[id]);
  if(!rowCount)return null;

  const {rows}=await client.query('DELETE FROM files WHERE piece_id=$1 RETURNING path',[id]);
  const paths=rows.map(({path})=>{
   if(!path||path!==basename(path)||path==='.'||path==='..')throw new Error('Nieprawidłowa ścieżka zapisanego załącznika.');
   return join(uploadDirectory,path);
  });
  await client.query('DELETE FROM piece_history WHERE piece_id=$1',[id]);
  await client.query('DELETE FROM pieces WHERE id=$1',[id]);
  await client.query('COMMIT');
  committed=true;
  return paths;
 }finally{
  try{
   if(!committed)await client.query('ROLLBACK');
  }finally{
   client.release();
  }
 }
}

router.delete('/:id/permanent',requireAdmin,async(req,res,next)=>{
 try{
  const {id}=req.params;
  if(!bigintId.safeParse(id).success)return res.status(400).json({error:'Nieprawidłowe ID'});
  const paths=await deletePiece(id);
  if(paths===null)return res.status(404).json({error:'Nie znaleziono'});

  const removed=await Promise.all(paths.map(removePieceFile));
  if(removed.includes(false))return res.status(500).json({
   error:'Kawałek został usunięty z bazy, ale nie udało się usunąć wszystkich załączników z dysku.',
   code:'PIECE_FILE_CLEANUP_FAILED'
  });
  res.status(204).end();
 }catch(e){next(e);}
});
router.get('/:id/history',requireAdmin,async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('SELECT * FROM piece_history WHERE piece_id=$1 ORDER BY changed_at DESC LIMIT 100',[id]);res.json(rows);}catch(e){next(e);}});
export default router;
