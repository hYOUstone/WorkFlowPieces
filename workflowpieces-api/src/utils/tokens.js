import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { query } from '../db.js';
export const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
export function accessToken(user) {
 return jwt.sign({sub:String(user.id),role:user.role},process.env.JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN||'15m',issuer:'workflowpieces-api'});
}
export async function createRefresh(userId){
 const token=crypto.randomBytes(48).toString('hex');
 const days=Number(process.env.REFRESH_DAYS||7);
 await query('INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 * INTERVAL \'1 day\'))',[userId,hashToken(token),days]);
 return token;
}
