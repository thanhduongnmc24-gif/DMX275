import { getSessionUser, jsonResponse } from '../../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(request, env);
  if (!user) {
    return jsonResponse({ user: null }, 401);
  }
  return jsonResponse({ user });
}
