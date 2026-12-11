import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type"};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:cors});
  try {
    const authHeader = req.headers.get("Authorization") || "";
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const caller = createClient(url, anon, {global:{headers:{Authorization:authHeader}}});
    const {data:{user}} = await caller.auth.getUser();
    if (!user) throw new Error("Não autenticado");
    const admin = createClient(url, service);
    const {data:profile} = await admin.from("profiles").select("role,active").eq("id",user.id).single();
    if (!profile?.active || profile.role !== "tecnico") throw new Error("Sem permissão");
    const body = await req.json();
    if (body.action === "update-email") {
      const targetId = String(body.user_id || "");
      const newEmail = String(body.email || "").trim().toLowerCase();
      if (!targetId || !/^[^\s@]+@ifms\.edu\.br$/i.test(newEmail)) throw new Error("Informe um e-mail institucional @ifms.edu.br.");
      const {data:emailOwner,error:ownerError} = await admin.from("profiles").select("id").eq("email",newEmail).neq("id",targetId).maybeSingle();
      if (ownerError) throw ownerError;
      if (emailOwner) throw new Error("Este e-mail já pertence a outro usuário.");
      const {error:authEmailError} = await admin.auth.admin.updateUserById(targetId,{email:newEmail,email_confirm:true});
      if (authEmailError) throw authEmailError;
      const {error:profileEmailError} = await admin.from("profiles").update({email:newEmail}).eq("id",targetId);
      if (profileEmailError) throw profileEmailError;
      return new Response(JSON.stringify({ok:true,email:newEmail}),{headers:{...cors,"Content-Type":"application/json"}});
    }
    const {password,role} = body;
    const email = String(body.email || "").trim().toLowerCase();
    const siape = String(body.siape || "").trim();
    const full_name = String(body.full_name || "").trim();
    if (!email || !password || !siape || !full_name || !["tecnico","supervisor"].includes(role)) throw new Error("Dados inválidos");
    if (!/^[^\s@]+@ifms\.edu\.br$/i.test(email) || !/^\d{5,12}$/.test(siape)) throw new Error("Informe e-mail institucional e SIAPE válidos.");
    // Valida a identidade antes de conceder um perfil à conta existente.
    for (const table of ["servers", "profiles"]) {
      for (const [field,value] of [["email",email],["siape",siape]]) {
        const {data:owners,error:identityError} = await admin.from(table).select("email,siape").eq(field,value);
        if (identityError) throw identityError;
        if (owners?.some(owner => owner.email.toLowerCase() !== email || owner.siape !== siape)) throw new Error("O e-mail ou SIAPE já está vinculado a outra pessoa. Confira os dados do cadastro.");
      }
    }
    let targetId: string | undefined;
    let createdHere = false;
    // Contas Google já existentes não devem ser recriadas nem ter a senha alterada.
    for (let page = 1; ; page++) {
      const {data:users,error:listError} = await admin.auth.admin.listUsers({page,perPage:1000});
      if (listError) throw listError;
      targetId = users.users.find(account => account.email?.toLowerCase() === email)?.id;
      if (targetId || users.users.length < 1000) break;
    }
    if (!targetId) {
      const {data:created,error} = await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name,siape}});
      if (error) throw error;
      targetId = created.user.id;
      createdHere = true;
    }
    const {error:profileError} = await admin.from("profiles").upsert({id:targetId,email,siape,full_name,role,active:true},{onConflict:"id"});
    if (profileError) { if (createdHere) await admin.auth.admin.deleteUser(targetId); throw profileError; }
    return new Response(JSON.stringify({ok:true,id:targetId,reused:!createdHere}),{headers:{...cors,"Content-Type":"application/json"}});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ok:false,error:message}),{status:400,headers:{...cors,"Content-Type":"application/json"}});
  }
});
