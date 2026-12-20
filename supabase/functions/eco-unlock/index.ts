import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Método não permitido." }, 405);
  }

  let code: unknown;
  try {
    ({ code } = await request.json());
  } catch {
    return jsonResponse({ error: "Envie um código válido." }, 400);
  }
  if (typeof code !== "string" || !/^[A-Z0-9]{6,8}$/i.test(code.trim())) {
    return jsonResponse({ error: "Código inválido." }, 400);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !serviceRoleKey) {
    return jsonResponse({ error: "A função de acesso às memórias não está configurada." }, 500);
  }

  const supabase = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: session, error } = await supabase
    .from("eco_sessions")
    .select("id, code, title, description, story, audio_path, audio_name, video_path, video_name, created_at")
    .eq("code", code.trim().toUpperCase())
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    return jsonResponse({ error: "Não foi possível consultar a memória." }, 500);
  }
  if (!session) {
    return jsonResponse({ error: "Memória não encontrada." }, 404);
  }

  const signMedia = async (path: string | null) => {
    if (!path) return null;
    const { data, error: signingError } = await supabase.storage
      .from("eco-media")
      .createSignedUrl(path, 86400);
    if (signingError) throw signingError;
    return data.signedUrl;
  };

  try {
    const [audio_url, video_url] = await Promise.all([
      signMedia(session.audio_path),
      signMedia(session.video_path)
    ]);
    return jsonResponse({ ...session, audio_url, video_url }, 200);
  } catch {
    return jsonResponse({ error: "Não foi possível preparar a mídia da memória." }, 500);
  }
});
