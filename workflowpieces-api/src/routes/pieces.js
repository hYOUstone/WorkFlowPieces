import {join} from 'node:path';
import {Router} from 'express';
import {z} from 'zod';
import {pool,query} from '../db.js';
import {requireAuth,requireAdmin} from '../middleware/auth.js';
import {receivePieceFile,removePieceFile,storePieceFile,uploadDirectory} from '../utils/piece-files.js';
const router=Router();router.use(requireAuth);
const pieceType=z.enum(['tekstowy','obrazkowy','filmowy']);
const schema=z.object({nazwa:z.string().trim().min(1).max(100),kawalek:z.string().min(1).max(100000).optional(),typ:pieceType,aktywny:z.boolean().optional()}).strict();
const editSchema=schema.partial();
const idOf=req=>{const p=z.coerce.number().int().positive().safeParse(req.params.id);return p.success?p.data:null;};
router.get('/',async(req,res,next)=>{try{
 const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit)||20));
 const args=[];const filters=[];
 if(req.query.typ){
  const parsed=pieceType.safeParse(req.query.typ);if(!parsed.success)return res.status(400).json({error:'Typ musi być tekstowy, obrazkowy lub filmowy.'});
  args.push(parsed.data);filters.push(`p.typ=$${args.length}`);
 }
 if(req.query.aktywny!==undefined){if(!['true','false'].includes(String(req.query.aktywny)))return res.status(400).json({error:'aktywny musi być true lub false'});args.push(req.query.aktywny==='true');filters.push(`p.aktywny=$${args.length}`);}
 const where=filters.length?'WHERE '+filters.join(' AND '):'';
 const count=await query(`SELECT COUNT(*)::int AS total FROM pieces p ${where}`,args);
 const result=await query(`SELECT p.*,to_jsonb(f)-'piece_id' AS plik,u.username AS modyfikujacy_login FROM pieces p JOIN users u ON u.id=p.uzytkownik_modyfikujacy LEFT JOIN files f ON f.piece_id=p.id ${where} ORDER BY p.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,limit,(page-1)*limit]);
 res.json({data:result.rows,page,limit,total:count.rows[0].total});
 }catch(e){next(e);}});
router.get('/:id',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {rows}=await query("SELECT p.*,to_jsonb(f)-'piece_id' AS plik FROM pieces p LEFT JOIN files f ON f.piece_id=p.id WHERE p.id=$1",[id]);
 if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);
 }catch(e){next(e);}});

async function savePiece(req){
 const editing=req.method!=='POST';
 const id=editing?idOf(req):null;
 if(editing&&!id)return {status:400,error:'Nieprawidłowe ID'};
 const body=req.body;
 const active=body?.aktywny;
 const fields=req.is('multipart/form-data')&&(active==='true'||active==='false')
  ? {...body,aktywny:active==='true'} : body;
 const parsed=(editing?editSchema:schema).safeParse(fields);
 if(!parsed.success)return {status:400,error:parsed.error.flatten()};
 if(editing&&!req.file&&!Object.keys(parsed.data).length)return {status:400,error:'Nie podano zmian.'};

 const client=await pool.connect();
 let committed=false;
 try{
  await client.query('BEGIN');
  const previous=editing?(await client.query('SELECT * FROM pieces WHERE id=$1 FOR UPDATE',[id])).rows[0]:null;
  if(editing&&!previous)return {status:404,error:'Nie znaleziono'};
  const oldFile=editing?(await client.query('SELECT path,nazwa,mime_type FROM files WHERE piece_id=$1',[id])).rows[0]:null;
  const {nazwa,typ,kawalek,aktywny=true}={...previous,...parsed.data};
  const text=typ==='tekstowy';
  if(text&&(!kawalek||req.file))return {status:400,error:'Kawałek tekstowy wymaga treści tekstowej i nie przyjmuje pliku.'};
  if(!text&&parsed.data.kawalek!==undefined)return {status:400,error:'Kawałek obrazkowy lub filmowy nie przyjmuje treści tekstowej.'};

  const plik=req.file ? await storePieceFile(req.file,typ) : (previous?.typ===typ ? oldFile : null);
  if(!text&&!plik){
   const formats=typ==='obrazkowy'?'JPG, PNG, GIF lub WebP':'MP4 lub WebM';
   return {status:400,error:`Wybierz plik w formacie ${formats}.`};
  }

  const values=[nazwa,text?kawalek:null,typ,aktywny,req.user.id];
  const {rows:[piece]}=editing
   ? await client.query('UPDATE pieces SET nazwa=$1,kawalek=$2,typ=$3,aktywny=$4,uzytkownik_modyfikujacy=$5,data_modyfikacji=NOW() WHERE id=$6 RETURNING *',[...values,id])
   : await client.query('INSERT INTO pieces(nazwa,kawalek,typ,aktywny,uzytkownik_modyfikujacy) VALUES($1,$2,$3,$4,$5) RETURNING *',values);
  if(req.file){
   await client.query(`INSERT INTO files(piece_id,path,nazwa,mime_type) VALUES($1,$2,$3,$4)
    ON CONFLICT(piece_id) DO UPDATE SET path=EXCLUDED.path,nazwa=EXCLUDED.nazwa,mime_type=EXCLUDED.mime_type`,[piece.id,plik.path,plik.nazwa,plik.mime_type]);
  }else if(oldFile&&!plik){
   await client.query('DELETE FROM files WHERE piece_id=$1',[id]);
  }
  if(editing){
   await client.query('INSERT INTO piece_history(piece_id,changed_by,action,previous_value) VALUES($1,$2,$3,$4)',[id,req.user.id,'UPDATE',JSON.stringify({...previous,plik:oldFile??null})]);
  }
  await client.query('COMMIT');
  committed=true;
  return {status:editing?200:201,piece:{...piece,plik:plik??null},obsoletePath:oldFile?.path!==plik?.path?oldFile?.path:null};
 }finally{
  try{
   if(!committed)await client.query('ROLLBACK');
  }finally{
   client.release();
  }
 }
}

async function save(req,res,next){
 let result;
 try{
  try{
   result=await savePiece(req);
  }finally{
   if(req.file&&!result?.piece)await removePieceFile(req.file.path);
  }
  if(result.error)return res.status(result.status).json({error:result.error});
  if(result.obsoletePath)await removePieceFile(join(uploadDirectory,result.obsoletePath));
  res.status(result.status).json(result.piece);
 }catch(e){next(e);}
}

router.post('/',receivePieceFile,save);
router.patch('/:id',receivePieceFile,save);router.put('/:id',receivePieceFile,save);
router.get('/:id/file',async(req,res,next)=>{try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const {rows:[plik]}=await query('SELECT path,nazwa,mime_type FROM files WHERE piece_id=$1',[id]);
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
