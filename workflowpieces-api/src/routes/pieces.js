import {join} from 'node:path';
import {Router} from 'express';
import {z} from 'zod';
import {pool,query} from '../db.js';
import {requireAuth,requireAdmin} from '../middleware/auth.js';
import {pieceFileKinds,receivePieceFiles,removePieceFile,storePieceFile,uploadDirectory} from '../utils/piece-files.js';
const router=Router();router.use(requireAuth);
const schema=z.object({nazwa:z.string().trim().min(1).max(100),kawalek:z.string().max(100000).nullable().optional(),aktywny:z.boolean().optional()}).strict();
const editSchema=schema.partial().extend({usun_obraz:z.boolean().optional(),usun_film:z.boolean().optional()});
const idOf=req=>{const p=z.coerce.number().int().positive().safeParse(req.params.id);return p.success?p.data:null;};
const pieceFilesSql=pieceId=>`(
 SELECT COALESCE(jsonb_object_agg(f.rodzaj,to_jsonb(f)-'piece_id'-'rodzaj'),'{}'::jsonb)
 FROM files f WHERE f.piece_id=${pieceId}
)`;
router.get('/',async(req,res,next)=>{try{
 const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit)||20));
 const args=[];const filters=[];
 if(req.query.aktywny!==undefined){if(!['true','false'].includes(String(req.query.aktywny)))return res.status(400).json({error:'aktywny musi być true lub false'});args.push(req.query.aktywny==='true');filters.push(`p.aktywny=$${args.length}`);}
 const where=filters.length?'WHERE '+filters.join(' AND '):'';
 const count=await query(`SELECT COUNT(*)::int AS total FROM pieces p ${where}`,args);
 const result=await query(`SELECT p.*,${pieceFilesSql('p.id')} AS pliki,u.username AS modyfikujacy_login FROM pieces p JOIN users u ON u.id=p.uzytkownik_modyfikujacy ${where} ORDER BY p.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,limit,(page-1)*limit]);
 res.json({data:result.rows,page,limit,total:count.rows[0].total});
 }catch(e){next(e);}});
router.get('/:id',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {rows}=await query(`SELECT p.*,${pieceFilesSql('p.id')} AS pliki FROM pieces p WHERE p.id=$1`,[id]);
 if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);
 }catch(e){next(e);}});

async function savePiece(req,uploads){
 const editing=req.method!=='POST';
 const id=editing?idOf(req):null;
 if(editing&&!id)return {status:400,error:'Nieprawidłowe ID'};
 const multipart=req.is('multipart/form-data');
 const fields=multipart?{...req.body}:req.body;
 if(multipart){
  for(const field of ['aktywny','usun_obraz','usun_film']){
   if(fields[field]==='true'||fields[field]==='false')fields[field]=fields[field]==='true';
  }
 }
 const parsed=(editing?editSchema:schema).safeParse(fields);
 if(!parsed.success)return {status:400,error:parsed.error.flatten()};
 if(editing&&!uploads.length&&!Object.keys(parsed.data).length)return {status:400,error:'Nie podano zmian.'};
 if(uploads.some(({fieldname})=>parsed.data[`usun_${fieldname}`])){
  return {status:400,error:'Nie można jednocześnie podmienić i usunąć tego samego pliku.'};
 }

 const client=await pool.connect();
 let committed=false;
 try{
  await client.query('BEGIN');
  const previous=editing?(await client.query('SELECT * FROM pieces WHERE id=$1 FOR UPDATE',[id])).rows[0]:null;
  if(editing&&!previous)return {status:404,error:'Nie znaleziono'};
  const oldFiles=editing?(await client.query(`SELECT ${pieceFilesSql('$1')} AS pliki`,[id])).rows[0].pliki:{};
  const {nazwa,kawalek,aktywny=true}={...previous,...parsed.data};
  const pliki={...oldFiles};
  for(const rodzaj of pieceFileKinds){
   if(parsed.data[`usun_${rodzaj}`])delete pliki[rodzaj];
  }
  for(const upload of uploads){
   const plik=await storePieceFile(upload);
   if(!plik){
    const error=upload.fieldname==='obraz'?'Wybierz obraz w formacie JPG, PNG, GIF lub WebP.':'Wybierz film w formacie MP4 lub WebM.';
    return {status:400,error};
   }
   pliki[upload.fieldname]=plik;
  }
  if(!kawalek&&!Object.keys(pliki).length)return {status:400,error:'Wpisz treść lub dołącz co najmniej jeden plik.'};

  const values=[nazwa,kawalek||null,aktywny,req.user.id];
  const {rows:[piece]}=editing
   ? await client.query('UPDATE pieces SET nazwa=$1,kawalek=$2,aktywny=$3,uzytkownik_modyfikujacy=$4,data_modyfikacji=NOW() WHERE id=$5 RETURNING *',[...values,id])
   : await client.query('INSERT INTO pieces(nazwa,kawalek,aktywny,uzytkownik_modyfikujacy) VALUES($1,$2,$3,$4) RETURNING *',values);
  for(const {fieldname} of uploads){
   const plik=pliki[fieldname];
   await client.query(`INSERT INTO files(piece_id,path,nazwa,mime_type) VALUES($1,$2,$3,$4)
    ON CONFLICT(piece_id,rodzaj) DO UPDATE SET path=EXCLUDED.path,nazwa=EXCLUDED.nazwa,mime_type=EXCLUDED.mime_type`,[piece.id,plik.path,plik.nazwa,plik.mime_type]);
  }
  const removedKinds=pieceFileKinds.filter(rodzaj=>oldFiles[rodzaj]&&!pliki[rodzaj]);
  if(removedKinds.length){
   await client.query('DELETE FROM files WHERE piece_id=$1 AND rodzaj=ANY($2)',[id,removedKinds]);
  }
  if(editing){
   await client.query('INSERT INTO piece_history(piece_id,changed_by,action,previous_value) VALUES($1,$2,$3,$4)',[id,req.user.id,'UPDATE',JSON.stringify({...previous,pliki:oldFiles})]);
  }
  await client.query('COMMIT');
  committed=true;
  const obsoletePaths=Object.entries(oldFiles)
   .filter(([rodzaj,plik])=>plik.path!==pliki[rodzaj]?.path)
   .map(([,plik])=>plik.path);
  return {status:editing?200:201,piece:{...piece,pliki},obsoletePaths};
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
  await Promise.all(result.obsoletePaths.map(path=>removePieceFile(join(uploadDirectory,path))));
  res.status(result.status).json(result.piece);
 }catch(e){next(e);}
}

router.post('/',receivePieceFiles,save);
router.patch('/:id',receivePieceFiles,save);router.put('/:id',receivePieceFiles,save);
router.get('/:id/file/:rodzaj',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {rodzaj}=req.params;
 if(!pieceFileKinds.includes(rodzaj))return res.status(400).json({error:'Wybierz obraz lub film.'});
 const {rows:[plik]}=await query('SELECT path,nazwa,mime_type FROM files WHERE piece_id=$1 AND rodzaj=$2',[id,rodzaj]);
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
router.get('/:id/history',requireAdmin,async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('SELECT * FROM piece_history WHERE piece_id=$1 ORDER BY changed_at DESC LIMIT 100',[id]);res.json(rows);}catch(e){next(e);}});
export default router;
