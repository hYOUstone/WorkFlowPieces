import jwt from 'jsonwebtoken';
import {query} from '../db.js';
export async function requireAuth(req,res,next){
 try {
  const match=/^Bearer (.+)$/i.exec(req.headers.authorization||'');
  if(!match) return res.status(401).json({error:'Brak tokenu dostępu'});
  const payload=jwt.verify(match[1],process.env.JWT_SECRET,{issuer:'workflowpieces-api'});
  const {rows}=await query('SELECT id,username,email,role,active FROM users WHERE id=$1',[payload.sub]);
  if(!rows[0]?.active) return res.status(401).json({error:'Konto nieaktywne'});
  req.user=rows[0]; next();
 }catch(e){if(e.name==='JsonWebTokenError'||e.name==='TokenExpiredError')return res.status(401).json({error:'Nieprawidłowy lub wygasły token'});next(e);}
}
export function requireAdmin(req,res,next){if(req.user.role!=='admin')return res.status(403).json({error:'Brak uprawnień'});next();}
