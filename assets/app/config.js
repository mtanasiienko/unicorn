// Налаштування кабінету Zlit Insights. Ті самі значення, що в index.html лендінгу.
// SUPABASE_KEY — publishable key: він публічний за задумом, дані захищає Row Level Security (supabase/insights.sql).
export const SUPABASE_URL = 'https://mjdamwkevwkqtlfukcev.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_MFj3gamJaAkWxVfnmhdpfA_kDoy5gNx';
// Персональне посилання ліда: токен іде після #, тож не потрапляє в логи сервера і в Referer.
export const linkFor = (token) => location.origin + '/r/#' + token;
export const createSb = () => window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
