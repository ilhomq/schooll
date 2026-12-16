"use strict";
require("dotenv").config();
const express=require("express"),helmet=require("helmet"),cors=require("cors"),rateLimit=require("express-rate-limit"),cookieParser=require("cookie-parser"),
 bcrypt=require("bcryptjs"),jwt=require("jsonwebtoken"),crypto=require("crypto"),path=require("path"),{Pool}=require("pg"),{z}=require("zod");
const E=process.env,PROD=E.NODE_ENV==="production",PORT=+E.PORT||3000,CK=E.COOKIE_NAME||"__session";   // Firebase Hosting пропускает к бэкенду только cookie с именем __session
const REQUIRED_ENV=["DATABASE_URL","JWT_SECRET","QR_SECRET"];
const missingEnv=()=>REQUIRED_ENV.filter(k=>!E[k]||(k!=="DATABASE_URL"&&E[k].length<32));
// Не завершаем процесс при импорте на Vercel: переменные окружения задаются в Dashboard.
const pool=E.DATABASE_URL?new Pool({connectionString:E.DATABASE_URL,ssl:E.PGSSL==="true"?{rejectUnauthorized:false}:undefined}):null;
const q=(t,p)=>pool?pool.query(t,p):Promise.reject(new Error("DATABASE_URL is not configured"));
const app=express();app.set("trust proxy",+E.TRUST_PROXY||1);
app.use(helmet({contentSecurityPolicy:{useDefaults:false,directives:{defaultSrc:["'self'"],scriptSrc:["'self'","'unsafe-inline'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],...(PROD?{upgradeInsecureRequests:[]}:{})}}}));
if(E.CORS_ORIGIN)app.use(cors({origin:E.CORS_ORIGIN.split(","),credentials:true}));
app.use(express.json({limit:"64kb"}),cookieParser());
app.use("/api",(req,res,next)=>{res.set("Cache-Control","no-store");const missing=missingEnv();if(missing.length)return res.status(503).json({error:"server_not_configured",missing});next()});

/* ── утилиты ── */
const wrap=f=>(a,b,c)=>f(a,b,c).catch(c),UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,error,details)=>Object.assign(new Error(error),{status,details});
const parse=(s,b)=>{const r=s.safeParse(b);if(!r.success)throw fail(400,"validation",r.error.issues.map(i=>i.path.join(".")+": "+i.message));return r.data};
const mask=s=>String(s).split(" ").map(w=>w.length>2?w[0]+"•".repeat(w.length-2)+w.slice(-1):w).join(" ");
const qrHash=(id,num)=>crypto.createHmac("sha256",E.QR_SECRET).update(`${id}|${num}`).digest("hex");
const pub=u=>({id:u.id,full_name:u.full_name,email:u.email,phone:u.phone,role:u.role,school_id:u.school_id});
const sign=u=>jwt.sign({sub:u.id,role:u.role},E.JWT_SECRET,{expiresIn:"7d",issuer:"dsf"});
const setCookie=(res,t)=>res.cookie(CK,t,{httpOnly:true,sameSite:"lax",secure:PROD,maxAge:7*864e5,path:"/"});
const auth=roles=>(req,res,next)=>{const t=req.cookies[CK]||(req.headers.authorization||"").replace(/^Bearer /,"");
 try{req.user=jwt.verify(t,E.JWT_SECRET,{issuer:"dsf"})}catch{return res.status(401).json({error:"auth_required"})}
 if(roles&&!roles.includes(req.user.role))return res.status(403).json({error:"forbidden"});next()};
const ip=req=>(E.BEHIND_FIREBASE==="true"&&req.get("fastly-client-ip"))||req.ip;   // реальный IP посетителя за Firebase Hosting
const lim=(min,n)=>rateLimit({keyGenerator:ip,windowMs:min*60*1000,limit:n,standardHeaders:true,legacyHeaders:false,message:{error:"too_many_requests"}});
const authLimit=lim(15,30),pubLimit=lim(1,60);

/* ── схемы валидации ── */
const TYPES=["certificate","transcript","enrollment","reference","medical","award","diploma"],PFX={certificate:"CERT",transcript:"TRN",enrollment:"ENR",reference:"REF",medical:"MED",award:"AWD",diploma:"DIP"};
const regS=z.object({full_name:z.string().trim().min(3).max(120),email:z.string().trim().toLowerCase().email().max(120),phone:z.union([z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/),z.literal("")]).optional(),
 password:z.string().min(8).max(100),role:z.enum(["student","parent"]).default("student"),school_id:z.coerce.number().int().positive().optional()});
const logS=z.object({email:z.string().trim().toLowerCase().email(),password:z.string().min(1).max(100)});
const docS=z.object({type:z.enum(TYPES),title:z.string().trim().max(160).optional(),school_id:z.coerce.number().int().positive().optional(),issued_at:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
 file_url:z.string().url().max(500).refine(u=>u.startsWith("https://"),"только https").optional(),data_json:z.record(z.any()).default({}),user_id:z.string().uuid().optional(),status:z.enum(["pending","verified"]).optional()});

/* ── авторизация ── */
const DUMMY=bcrypt.hashSync("dummy-password",12);
app.post("/api/auth/register",authLimit,wrap(async(req,res)=>{const b=parse(regS,req.body),h=await bcrypt.hash(b.password,12);
 const{rows:[u]}=await q("INSERT INTO users(full_name,email,phone,role,password_hash,school_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[b.full_name,b.email,b.phone||null,b.role,h,b.school_id||null]);
 setCookie(res,sign(u));res.status(201).json({user:pub(u)})}));
app.post("/api/auth/login",authLimit,wrap(async(req,res)=>{const b=parse(logS,req.body),{rows:[u]}=await q("SELECT * FROM users WHERE lower(email)=$1 AND is_active",[b.email]);
 const ok=await bcrypt.compare(b.password,u?u.password_hash:DUMMY);if(!u||!ok)throw fail(401,"invalid_credentials");
 await q("UPDATE users SET last_login_at=now() WHERE id=$1",[u.id]);setCookie(res,sign(u));res.json({user:pub(u)})}));
app.post("/api/auth/logout",(req,res)=>{res.clearCookie(CK,{path:"/"});res.json({ok:true})});
app.get("/api/auth/me",wrap(async(req,res)=>{let id;try{id=jwt.verify(req.cookies[CK]||(req.headers.authorization||"").replace(/^Bearer /,""),E.JWT_SECRET,{issuer:"dsf"}).sub}catch{return res.json({user:null})}
 const{rows:[u]}=await q("SELECT * FROM users WHERE id=$1 AND is_active",[id]);res.json({user:u?pub(u):null})}));
app.get("/api/schools",wrap(async(_,res)=>{res.json({schools:(await q("SELECT id,name,city,region,kind FROM schools ORDER BY region,name")).rows})}));

/* ── документы ── */
const BASE="SELECT d.id,d.type,d.title,d.document_number,d.file_url,d.data_json,d.qr_hash,d.status,d.issued_at::text AS issued_at,d.created_at,s.name AS school_name,u.full_name AS owner_name FROM documents d JOIN users u ON u.id=d.user_id LEFT JOIN schools s ON s.id=d.school_id";
app.get("/api/documents",auth(["student","parent","admin"]),wrap(async(req,res)=>{const{sub,role}=req.user,st=req.query.status;let w,p=[];
 if(st&&!["pending","verified","rejected","revoked"].includes(st))throw fail(400,"bad_status");
 if(role==="admin"){w=st?"d.status=$1":"TRUE";if(st)p.push(st)}
 else if(role==="parent"){w="(d.user_id=$1 OR d.user_id IN (SELECT student_id FROM guardianships WHERE parent_id=$1))";p.push(sub)}
 else{w="d.user_id=$1";p.push(sub)}
 p.push(Math.min(+req.query.limit||50,100),Math.max(+req.query.offset||0,0));
 res.json({documents:(await q(`${BASE} WHERE ${w} ORDER BY d.created_at DESC LIMIT $${p.length-1} OFFSET $${p.length}`,p)).rows})}));
app.post("/api/documents",auth(["student","parent","admin"]),wrap(async(req,res)=>{const b=parse(docS,req.body),adm=req.user.role==="admin";
 if(JSON.stringify(b.data_json).length>20000)throw fail(413,"data_too_large");
 const owner=adm&&b.user_id?b.user_id:req.user.sub,status=adm&&b.status?b.status:"pending",ver=status==="verified",id=crypto.randomUUID(),yr=(b.issued_at||new Date().toISOString()).slice(0,4);
 const num=`TJ-${PFX[b.type]}-${yr}-${String((await q("SELECT nextval('doc_number_seq') AS n")).rows[0].n).padStart(6,"0")}`;
 const{rows:[d]}=await q("INSERT INTO documents(id,user_id,school_id,type,title,document_number,file_url,data_json,qr_hash,status,issued_at,verified_at,verified_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
  [id,owner,b.school_id||null,b.type,b.title||null,num,b.file_url||null,b.data_json,qrHash(id,num),status,b.issued_at||null,ver?new Date():null,ver?req.user.sub:null]);
 res.status(201).json({document:(await q(`${BASE} WHERE d.id=$1`,[d.id])).rows[0]})}));
app.patch("/api/documents/:id/status",auth(["admin"]),wrap(async(req,res)=>{const{status}=parse(z.object({status:z.enum(["verified","rejected","revoked"])}),req.body);if(!UUID.test(req.params.id))throw fail(400,"bad_id");
 const ver=status==="verified",{rows:[d]}=await q("UPDATE documents SET status=$1,verified_at=$2,verified_by=$3 WHERE id=$4 RETURNING id,status,document_number",[status,ver?new Date():null,req.user.sub,req.params.id]);
 if(!d)throw fail(404,"not_found");res.json({document:d})}));

/* ── публичная проверка по QR (без авторизации) ── */
app.get("/api/verify/:docId",pubLimit,wrap(async(req,res)=>{const k=String(req.params.docId).trim().slice(0,64);
 const{rows:[d]}=await q(`SELECT d.id,d.type,d.title,d.document_number,d.qr_hash,d.status,d.issued_at::text AS issued_at,d.data_json,d.verified_at,s.name AS school,u.full_name FROM documents d JOIN users u ON u.id=d.user_id LEFT JOIN schools s ON s.id=d.school_id WHERE ${UUID.test(k)?"d.id=$1::uuid":"d.document_number=$1"}`,[k]);
 q("INSERT INTO verification_log(document_id,query,found,ip_hash,ua) VALUES($1,$2,$3,$4,$5)",[d?d.id:null,k,!!d,crypto.createHash("sha256").update((ip(req)||"")+E.QR_SECRET).digest("hex").slice(0,16),(req.get("user-agent")||"").slice(0,200)]).catch(()=>{});
 res.set("Cache-Control","no-store");if(!d)return res.status(404).json({valid:false,status:"not_found"});
 const a=Buffer.from(qrHash(d.id,d.document_number)),b=Buffer.from(d.qr_hash),intact=a.length===b.length&&crypto.timingSafeEqual(a,b);
 res.json({valid:intact&&d.status==="verified",status:intact?d.status:"tampered",document:{id:d.id,type:d.type,title:d.title,number:d.document_number,issued_at:d.issued_at,verified_at:d.verified_at,school:d.school,holder:mask(d.full_name),...(E.VERIFY_EXPOSE_DATA==="true"?{data:d.data_json}:{})}})}));
app.get("/api/health",wrap(async(_,res)=>{await q("SELECT 1");res.json({ok:true})}));

/* ── статика и ошибки ── */
app.use(express.static(path.join(__dirname,"..","public"),{extensions:["html"]}));
app.use("/api",(_,r)=>r.status(404).json({error:"not_found"}));
app.use((e,req,res,next)=>{if(e.type==="entity.parse.failed")return res.status(400).json({error:"bad_json"});if(e.status)return res.status(e.status).json({error:e.message,details:e.details});
 if(e.code==="23505")return res.status(409).json({error:"already_exists"});if(e.code==="23503"||e.code==="22P02")return res.status(400).json({error:"bad_reference"});console.error(e);res.status(500).json({error:"server_error"})});
// Vercel импортирует Express-приложение как функцию. Локально запускаем обычный HTTP-сервер.
if(require.main===module)app.listen(PORT,()=>console.log(`DSF listening on :${PORT}`));
module.exports=app;
