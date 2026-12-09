import {Router} from 'express';
import bcrypt from 'bcryptjs';
import {z} from 'zod';
import {query,pool} from '../db.js';
import {accessToken,createRefresh,hashToken} from '../utils/tokens.js';
import {requireAuth} from '../middleware/auth.js';
const router=Router();
router.post('/login',async(req,res,next)=>{try{
 const parsed=z.object({email:z.string().email(),password:z.string()}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Nieprawidłowe dane'});
 const {rows}=await query('SELECT * FROM users WHERE email=$1',[parsed.data.email.toLowerCase()]);
 const user=rows[0];if(!user||!user.active||!(await bcrypt.compare(parsed.data.password,user.password_hash)))return res.status(401).json({error:'Nieprawidłowe dane logowania'});
 res.json({accessToken:accessToken(user),refreshToken:await createRefresh(user.id),tokenType:'Bearer'});
 }catch(e){next(e);}});
router.post('/refresh',async(req,res,next)=>{const client=await pool.connect();try{
 const parsed=z.object({refreshToken:z.string().min(1)}).safeParse(req.body);if(!parsed.success)return res.status(400).json({error:'Brak refreshToken'});
 await client.query('BEGIN');
 const {rows}=await client.query('SELECT rt.id,rt.user_id,u.role,u.active FROM refresh_tokens rt JOIN users u ON u.id=rt.user_id WHERE rt.token_hash=$1 AND rt.revoked_at IS NULL AND rt.expires_at>NOW() FOR UPDATE OF rt',[hashToken(parsed.data.refreshToken)]);
 const record=rows[0];if(!record||!record.active){await client.query('ROLLBACK');return res.status(401).json({error:'Token odświeżania nieważny'});}
 await client.query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE id=$1',[record.id]);
 const crypto=await import('node:crypto');const token=crypto.randomBytes(48).toString('hex');
 await client.query("INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL '1 day'))",[record.user_id,hashToken(token),Number(process.env.REFRESH_DAYS||7)]);
 await client.query('COMMIT');res.json({accessToken:accessToken({id:record.user_id,role:record.role}),refreshToken:token,tokenType:'Bearer'});
 }catch(e){await client.query('ROLLBACK');next(e);}finally{client.release();}});
router.post('/logout',async(req,res,next)=>{try{
 const parsed=z.object({refreshToken:z.string().min(1)}).safeParse(req.body);if(!parsed.success)return res.status(400).json({error:'Brak refreshToken'});
 await query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1',[hashToken(parsed.data.refreshToken)]);res.status(204).end();
 }catch(e){next(e);}});
router.get('/me',requireAuth,(req,res)=>res.json(req.user));
export default router;
