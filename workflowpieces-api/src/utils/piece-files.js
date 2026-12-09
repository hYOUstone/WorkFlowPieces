import {mkdirSync} from 'node:fs';
import {chmod,open,rename,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fileTypeFromBuffer} from 'file-type';
import multer from 'multer';

export const uploadDirectory=resolve(process.env.UPLOAD_DIR||fileURLToPath(new URL('../../uploads/',import.meta.url)));
const incomingDirectory=join(uploadDirectory,'.incoming');
mkdirSync(incomingDirectory,{recursive:true,mode:0o700});

const allowedTypes={
 obraz:new Set(['image/jpeg','image/png','image/apng','image/gif','image/webp']),
 film:new Set(['video/mp4','video/webm'])
};
export const maxPieceImages=10;
const maxFiles=maxPieceImages+1;
const maxFields=maxPieceImages+4;

const receive=multer({
 dest:incomingDirectory,
 defParamCharset:'utf8',
 limits:{fileSize:100*1024*1024,files:maxFiles,fields:maxFields,parts:maxFiles+maxFields+1,fieldSize:256*1024,fieldNestingDepth:0}
}).fields([{name:'obraz',maxCount:maxPieceImages},{name:'film',maxCount:1}]);

export function receivePieceFiles(req,res,next){
 receive(req,res,(error)=>{
  if(!error)return next();
  if(error.storageErrors?.length)console.error('Nie udało się posprzątać przerwanego uploadu:',error.storageErrors);
  if(error.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:'Plik może mieć maksymalnie 100 MiB.'});
  if(error instanceof multer.MulterError || ['Multipart: Boundary not found','Malformed part header','Unexpected end of form'].includes(error.message)){
   return res.status(400).json({error:`Nieprawidłowy formularz. Można przesłać do ${maxPieceImages} obrazów i jeden film.`});
  }
  next(error);
 });
}

export async function storePieceFile(upload){
 const handle=await open(upload.path,'r');
 const sample=Buffer.alloc(Math.min(upload.size,64*1024));
 let bytesRead;
 try{
  ({bytesRead}=await handle.read(sample));
 }finally{
  await handle.close();
 }
 const detected=await fileTypeFromBuffer(sample.subarray(0,bytesRead));
 if(!allowedTypes[upload.fieldname].has(detected?.mime))return null;

 const path=`${upload.filename}.${detected.ext}`;
 const destination=join(uploadDirectory,path);
 await chmod(upload.path,0o600);
 await rename(upload.path,destination);
 upload.path=destination;
 return {path,nazwa:upload.originalname,mime_type:detected.mime};
}

export async function removePieceFile(path){
 try{
  await unlink(path);
  return true;
 }catch(error){
  if(error.code==='ENOENT')return true;
  console.error('Nie udało się usunąć pliku kawałka:',error);
  return false;
 }
}
