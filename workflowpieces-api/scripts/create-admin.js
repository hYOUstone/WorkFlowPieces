import 'dotenv/config';
import bcrypt from 'bcryptjs';
import {query,pool} from '../src/db.js';
const [username,email,password]=process.argv.slice(2);
if(!username||username.length<3||!email||!email.includes('@')||!password||password.length<12){console.error('Użycie: npm run create-admin -- LOGIN EMAIL HASLO_MIN_12_ZNAKOW');process.exitCode=1;}else{
 try{const hash=await bcrypt.hash(password,12);const {rows}=await query("INSERT INTO users(username,email,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id,username,email,role",[username,email.toLowerCase(),hash]);console.log('Utworzono administratora:',rows[0]);}catch(e){console.error('Błąd tworzenia administratora:',e.code==='23505'?'Login lub email jest zajęty':e.message);process.exitCode=1;}
}
await pool.end();
