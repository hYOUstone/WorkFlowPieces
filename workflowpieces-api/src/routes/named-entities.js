import {Router} from 'express';
import {z} from 'zod';
import {query} from '../db.js';
import {requireAuth,requireAdmin} from '../middleware/auth.js';

const schema=z.object({nazwa:z.string().trim().min(1).max(120)}).strict();
const idSchema=z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value=>value.length<19||value<='9223372036854775807');

export function namedEntities({table,duplicate,missing,inUse}){
 const router=Router();
 router.use(requireAuth);
 router.get('/',async(req,res,next)=>{try{
  const {rows}=await query(`SELECT id,nazwa FROM ${table} ORDER BY nazwa,id`);
  res.json(rows);
 }catch(e){next(e);}});

 router.use(requireAdmin);
 router.post('/',async(req,res,next)=>{try{
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:parsed.error.flatten()});
  const {rows}=await query(`INSERT INTO ${table}(nazwa) VALUES($1) RETURNING id,nazwa`,[parsed.data.nazwa]);
  res.status(201).json(rows[0]);
 }catch(e){if(e.code==='23505')return res.status(409).json({error:duplicate});next(e);}});
 router.patch('/:id',async(req,res,next)=>{try{
  if(!idSchema.safeParse(req.params.id).success)return res.status(400).json({error:'Nieprawidłowe ID'});
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:parsed.error.flatten()});
  const {rows}=await query(`UPDATE ${table} SET nazwa=$1 WHERE id=$2 RETURNING id,nazwa`,[parsed.data.nazwa,req.params.id]);
  if(!rows.length)return res.status(404).json({error:missing});
  res.json(rows[0]);
 }catch(e){if(e.code==='23505')return res.status(409).json({error:duplicate});next(e);}});
 router.delete('/:id',async(req,res,next)=>{try{
  if(!idSchema.safeParse(req.params.id).success)return res.status(400).json({error:'Nieprawidłowe ID'});
  const {rowCount}=await query(`DELETE FROM ${table} WHERE id=$1`,[req.params.id]);
  if(!rowCount)return res.status(404).json({error:missing});
  res.status(204).end();
 }catch(e){if(e.code==='23503')return res.status(409).json({error:inUse});next(e);}});
 return router;
}
