/* File locale chiffrée des notes en attente et espace enseignant. */
(() => {
  "use strict";
  const DB="examens-diocesains-offline", MARKS="pending-marks", WORKSPACE="teacher-workspace";
  const activeKeys=new Map();
  let opening;
  function openDb(){
    if(!("indexedDB" in window)) return Promise.reject(new Error("Le stockage hors ligne n'est pas disponible."));
    if(!opening) opening=new Promise((resolve,reject)=>{
      const req=indexedDB.open(DB,2);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(MARKS)){const s=db.createObjectStore(MARKS,{keyPath:"id"});s.createIndex("userId","userId",{unique:false});}
        if(!db.objectStoreNames.contains(WORKSPACE)){const s=db.createObjectStore(WORKSPACE,{keyPath:"userId"});s.createIndex("username","username",{unique:true});}
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error||new Error("Impossible d'ouvrir le stockage local."));
      req.onblocked=()=>reject(new Error("Ferme les autres onglets de l'application puis réessaie."));
    });
    return opening;
  }
  async function tx(storeName,mode,operation){
    const db=await openDb();
    return new Promise((resolve,reject)=>{
      const t=db.transaction(storeName,mode), store=t.objectStore(storeName); let req;
      t.oncomplete=()=>resolve(req&&req.result);
      t.onerror=()=>reject(t.error||new Error("Erreur du stockage local."));
      t.onabort=()=>reject(t.error||new Error("Enregistrement local interrompu."));
      try{req=operation(store);}catch(e){reject(e);}
    });
  }
  async function rawList(userId){
    const db=await openDb();
    return new Promise((resolve,reject)=>{
      const t=db.transaction(MARKS,"readonly"), req=t.objectStore(MARKS).index("userId").getAll(Number(userId));
      req.onsuccess=()=>resolve(req.result||[]);
      req.onerror=()=>reject(req.error||new Error("Lecture de la file locale impossible."));
      t.onerror=()=>reject(t.error||new Error("Erreur de lecture locale."));
    });
  }
  async function derive(pin,salt){
    const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(String(pin)),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt:new Uint8Array(salt),iterations:250000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  async function encrypt(pin,salt,payload){
    const iv=crypto.getRandomValues(new Uint8Array(12)), key=await derive(pin,salt);
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(payload)));
    return {iv:Array.from(iv),ciphertext:Array.from(new Uint8Array(cipher))};
  }
  async function decrypt(pin,salt,record){
    const key=await derive(pin,salt);
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(record.iv)},key,new Uint8Array(record.ciphertext));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function workspaceByUsername(username){
    const db=await openDb();
    return new Promise((resolve,reject)=>{
      const req=db.transaction(WORKSPACE,"readonly").objectStore(WORKSPACE).index("username").get(String(username).trim().toLowerCase());
      req.onsuccess=()=>resolve(req.result||null); req.onerror=()=>reject(req.error);
    });
  }
  async function encryptMark(record,key){
    const enc=await encrypt(key.pin,key.salt,record);
    return {id:record.id,userId:Number(record.userId),encrypted:true,version:1,iv:enc.iv,ciphertext:enc.ciphertext};
  }
  async function migrate(userId,key){
    for(const row of await rawList(userId)){
      if(row.encrypted){await decrypt(key.pin,key.salt,row);continue;}
      const replacement=await encryptMark(row,key);
      await tx(MARKS,"readwrite",s=>s.put(replacement)); // put atomique sur le même id, jamais delete avant.
    }
  }
  async function list(userId){
    let rows=await rawList(userId);
    const key=activeKeys.get(Number(userId));
    if(rows.length&&!key) throw new Error("Déverrouille ou active ton espace hors connexion avec ton code local pour accéder aux notes en attente.");
    if(key&&rows.some(row=>!row.encrypted)){await migrate(userId,key);rows=await rawList(userId);}
    const result=[];
    for(const row of rows){
      if(!row.encrypted) throw new Error("Une ancienne note n'a pas pu être chiffrée. Elle a été conservée ; réessaie le déverrouillage.");
      try{result.push(await decrypt(key.pin,key.salt,row));}
      catch{throw new Error("Une note chiffrée est illisible. Elle a été conservée ; vérifie le code local.");}
    }
    return result;
  }
  async function saveWorkspace(user,pin,workspace){
    if(!user||!user.id||!user.username||!["teacher","admin"].includes(user.role)) throw new Error("Profil enseignant invalide pour le stockage hors ligne.");
    if(!/^\d{6,12}$/.test(String(pin))) throw new Error("Le code hors ligne doit contenir de 6 à 12 chiffres.");
    const existing=await workspaceByUsername(user.username);
    if(existing&&Number(existing.userId)!==Number(user.id)) throw new Error("Un autre compte utilise déjà cet identifiant local.");
    if(existing){
      try{await decrypt(pin,existing.salt,existing);}
      catch{throw new Error("Le code local existant ne correspond pas. Déverrouille l'espace avec son ancien code avant de pouvoir le modifier ; les notes en attente sont ainsi protégées.");}
    }
    const salt=existing?existing.salt:Array.from(crypto.getRandomValues(new Uint8Array(16)));
    const payload={user:{id:Number(user.id),username:String(user.username),full_name:String(user.full_name||""),role:user.role},assignments:Array.isArray(workspace.assignments)?workspace.assignments:[],candidatesByAssignment:workspace.candidatesByAssignment||{},savedAt:new Date().toISOString()};
    const enc=await encrypt(pin,salt,payload);
    await tx(WORKSPACE,"readwrite",s=>s.put({userId:Number(user.id),username:String(user.username).trim().toLowerCase(),salt,iv:enc.iv,ciphertext:enc.ciphertext,updatedAt:payload.savedAt}));
    const key={pin:String(pin),salt}; activeKeys.set(Number(user.id),key);
    await migrate(user.id,key);
    return {updatedAt:payload.savedAt};
  }
  async function unlockWorkspace(username,pin){
    const record=await workspaceByUsername(username);
    if(!record) throw new Error("Aucun espace hors ligne n'a été préparé pour cet identifiant sur cet appareil.");
    let payload;
    try{payload=await decrypt(pin,record.salt,record);}
    catch{throw new Error("Code hors ligne incorrect ou données de l'espace local illisibles.");}
    const key={pin:String(pin),salt:record.salt}; activeKeys.set(Number(record.userId),key);
    await migrate(record.userId,key);
    return Object.assign({},payload,{updatedAt:record.updatedAt});
  }
  async function hasWorkspace(username){return Boolean(await workspaceByUsername(username));}
  window.ExamOfflineMarks=Object.freeze({
    async enqueue(userId,mark){
      const key=activeKeys.get(Number(userId));
      if(!key) throw new Error("Prépare et déverrouille ton espace hors connexion avant toute saisie sans réseau. Aucune note ne sera enregistrée en clair.");
      const existing=await list(userId);
      if(existing.some(x=>Number(x.assignmentId)===Number(mark.assignmentId)&&Number(x.candidateId)===Number(mark.candidateId))) throw new Error("Une note pour ce candidat est déjà en attente sur cet appareil. Synchronise-la avant toute nouvelle saisie.");
      const record={id:crypto.randomUUID?crypto.randomUUID():"op-"+Date.now()+"-"+Math.random().toString(16).slice(2),userId:Number(userId),assignmentId:Number(mark.assignmentId),candidateId:Number(mark.candidateId),tableNumber:String(mark.tableNumber||""),score:Number(mark.score),createdAt:new Date().toISOString(),status:"pending",lastError:null};
      const enc=await encryptMark(record,key);
      await tx(MARKS,"readwrite",s=>s.add(enc));
      return record;
    },
    list,
    async update(record){
      const key=activeKeys.get(Number(record.userId));
      if(!key) throw new Error("Déverrouille l'espace hors connexion avant de modifier la file.");
      const enc=await encryptMark(record,key);
      await tx(MARKS,"readwrite",s=>s.put(enc));
    },
    async remove(id){await tx(MARKS,"readwrite",s=>s.delete(id));},
    saveWorkspace,unlockWorkspace,hasWorkspace,
    isUnlocked(userId){return activeKeys.has(Number(userId));}
  });
})();