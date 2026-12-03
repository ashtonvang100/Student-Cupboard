import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {local} from './common.mjs';

const certDir=path.join(local,'https');
const caKey=path.join(certDir,'foodgenie-local-ca-key.pem');
const caCert=path.join(certDir,'foodgenie-local-ca.crt');
const serverKey=path.join(certDir,'server-key.pem');
const serverCert=path.join(certDir,'server-cert.pem');
const caSerial=path.join(certDir,'foodgenie-local-ca.srl');
const addressFile=path.join(certDir,'server-address.txt');
fs.mkdirSync(certDir,{recursive:true,mode:0o700});
fs.chmodSync(certDir,0o700);

function isPrivateIPv4(address){
 const parts=address.split('.').map(Number);
 return parts.length===4&&(parts[0]===10||(parts[0]===172&&parts[1]>=16&&parts[1]<=31)||(parts[0]===192&&parts[1]===168));
}
const interfaces=os.networkInterfaces();
const entries=Object.entries(interfaces).flatMap(([name,addresses])=>(addresses||[])
 .filter(address=>address.family==='IPv4'&&!address.internal)
 .map(address=>({name,address:address.address})));
const lan=entries.find(entry=>isPrivateIPv4(entry.address)&&/^(en|wlan|wifi)/i.test(entry.name))
 ??entries.find(entry=>isPrivateIPv4(entry.address))
 ??entries[0];
const ip=lan?.address||'127.0.0.1';

function openssl(args){
 const result=spawnSync('openssl',args,{encoding:'utf8'});
 if(result.error)throw result.error;
 if(result.status!==0)throw new Error((result.stderr||result.stdout||'OpenSSL failed').trim());
}
const addressMatches=fs.existsSync(addressFile)&&fs.readFileSync(addressFile,'utf8').trim()===ip;
const certValid=fs.existsSync(serverCert)&&spawnSync('openssl',['x509','-checkend','604800','-noout','-in',serverCert],{stdio:'ignore'}).status===0;
if(!addressMatches||!certValid||!fs.existsSync(serverKey)){
 if(!fs.existsSync(caKey)||!fs.existsSync(caCert)){
  openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',caKey,'-out',caCert,'-days','3650','-subj','/CN=FoodGenie Local Development CA','-addext','basicConstraints=critical,CA:TRUE,pathlen:0','-addext','keyUsage=critical,keyCertSign,cRLSign']);
  fs.chmodSync(caKey,0o600);
  fs.chmodSync(caCert,0o644);
 }
 const hostname=os.hostname().toLowerCase().replace(/[^a-z0-9.-]/g,'');
 const dnsNames=['localhost',...(hostname?[hostname,`${hostname}.local`]:[])];
 const altNames=[...dnsNames.map((name,index)=>`DNS.${index+1}=${name}`),'IP.1=127.0.0.1',`IP.2=${ip}`].join('\n');
 const extensions=path.join(certDir,'server-extensions.cnf');
 const csr=path.join(certDir,'server.csr');
 fs.writeFileSync(extensions,`[server_cert]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=@alt_names\n[alt_names]\n${altNames}\n`,{mode:0o600});
 if(!fs.existsSync(caSerial))fs.writeFileSync(caSerial,randomBytes(16).toString('hex').toUpperCase()+'\n',{mode:0o600});
 openssl(['req','-new','-newkey','rsa:2048','-nodes','-keyout',serverKey,'-out',csr,'-subj','/CN=FoodGenie Local']);
 openssl(['x509','-req','-in',csr,'-CA',caCert,'-CAkey',caKey,'-CAserial',caSerial,'-out',serverCert,'-days','365','-sha256','-extfile',extensions,'-extensions','server_cert']);
 fs.chmodSync(serverKey,0o600);
 fs.chmodSync(serverCert,0o644);
 fs.writeFileSync(addressFile,ip+'\n',{mode:0o600});
 fs.rmSync(csr,{force:true});
 fs.rmSync(extensions,{force:true});
}
console.log(`Phone camera URL: https://${ip}:5173`);
console.log(`Install and trust this certificate on the phone: ${caCert}`);
