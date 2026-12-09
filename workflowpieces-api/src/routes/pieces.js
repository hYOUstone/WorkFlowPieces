import {Router} from 'express';
import {z} from 'zod';
import {pool,query} from '../db.js';
import {requireAuth,requireAdmin} from '../middleware/auth.js';
const router=Router();router.use(requireAuth);
const schema=z.object({nazwa:z.string().trim().min(1).max(100),kawalek:z.string().min(1).max(100000),typ:z.string().trim().min(1).max(100),aktywny:z.boolean().optional()}).strict();
const idSchema=z.coerce.number().int().positive().safeParse;
const idOf=req=>{const p=z.coerce.number().int().positive().safeParse(req.params.id);return p.success?p.data:null;};
router.get('/',async(req,res,next)=>{try{
 const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));const limit=Math.max(1,Math.min(100,Number.parseInt(req.query.limit)||20));
 const args=[];const filters=[];
 if(req.query.typ){args.push(String(req.query.typ));filters.push(`p.typ=$${args.length}`);}
 if(req.query.aktywny!==undefined){if(!['true','false'].includes(String(req.query.aktywny)))return res.status(400).json({error:'aktywny musi być true lub false'});args.push(req.query.aktywny==='true');filters.push(`p.aktywny=$${args.length}`);}
 const where=filters.length?'WHERE '+filters.join(' AND '):'';
 const count=await query(`SELECT COUNT(*)::int AS total FROM pieces p ${where}`,args);
 const result=await query(`SELECT p.*,u.username AS modyfikujacy_login FROM pieces p JOIN users u ON u.id=p.uzytkownik_modyfikujacy ${where} ORDER BY p.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,limit,(page-1)*limit]);
 res.json({data:result.rows,page,limit,total:count.rows[0].total});
 }catch(e){next(e);}});
router.get('/:id',async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('SELECT * FROM pieces WHERE id=$1',[id]);if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);}catch(e){next(e);}});
router.post('/',async(req,res,next)=>{try{const parsed=schema.safeParse(req.body);if(!parsed.success)return res.status(400).json({error:parsed.error.flatten()});const {nazwa,kawalek,typ,aktywny=true}=parsed.data;const {rows}=await query('INSERT INTO pieces(nazwa,kawalek,typ,aktywny,uzytkownik_modyfikujacy) VALUES($1,$2,$3,$4,$5) RETURNING *',[nazwa,kawalek,typ,aktywny,req.user.id]);res.status(201).json(rows[0]);}catch(e){next(e);}});
async function update(req,res,next){const client=await pool.connect();try{
 const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});
 const parsed=schema.partial().refine(o=>Object.keys(o).length>0).safeParse(req.body);if(!parsed.success)return res.status(400).json({error:parsed.error.flatten()});
 await client.query('BEGIN');const old=await client.query('SELECT * FROM pieces WHERE id=$1 FOR UPDATE',[id]);if(!old.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'Nie znaleziono'});}
 const p={...old.rows[0],...parsed.data};
 const {rows}=await client.query('UPDATE pieces SET nazwa=$1,kawalek=$2,typ=$3,aktywny=$4,data_modyfikacji=NOW(),uzytkownik_modyfikujacy=$5 WHERE id=$6 RETURNING *',[p.nazwa,p.kawalek,p.typ,p.aktywny,req.user.id,id]);
 await client.query('INSERT INTO piece_history(piece_id,changed_by,action,previous_value) VALUES($1,$2,$3,$4)',[id,req.user.id,'UPDATE',JSON.stringify(old.rows[0])]);
 await client.query('COMMIT');res.json(rows[0]);
 }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}}
router.patch('/:id',update);router.put('/:id',update);
router.delete('/:id',async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('UPDATE pieces SET aktywny=FALSE,data_modyfikacji=NOW(),uzytkownik_modyfikujacy=$2 WHERE id=$1 RETURNING *',[id,req.user.id]);if(!rows[0])return res.status(404).json({error:'Nie znaleziono'});res.json(rows[0]);}catch(e){next(e);}});
router.get('/:id/history',requireAdmin,async(req,res,next)=>{try{const id=idOf(req);if(!id)return res.status(400).json({error:'Nieprawidłowe ID'});const {rows}=await query('SELECT * FROM piece_history WHERE piece_id=$1 ORDER BY changed_at DESC LIMIT 100',[id]);res.json(rows);}catch(e){next(e);}});
export default router;
