import { useEffect, useState } from 'react';
import api from '../services/api';

// Contact and access details shown on the public pages (landing, login, register).
export const CONTACT_EMAIL = 'admin@mail.zenhosta.com';
export const CONTACT_PHONE = '0851-5531-3144';
export const ACCESS_LINK = 'https://wa.me/6285155313144?text='
  + encodeURIComponent('Halo, saya ingin mencoba Zenhosta CRM untuk bisnis saya.');

// Waitlist for the MCP integration (not released yet).
export const WAITLIST_LINK = 'https://wa.me/6285155313144?text='
  + encodeURIComponent('Halo, saya ingin ikut daftar tunggu integrasi MCP Zenhosta CRM. Sistem yang saya pakai: ');

export const isLoggedIn = () => Boolean(localStorage.getItem('auth_token'));

// Whether self-service sign-up is open on this deployment.
// null while checking, then true or false (false when the check fails).
export function useRegistrationOpen() {
  const [open, setOpen] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get('/auth/registration')
      .then((res) => { if (alive) setOpen(Boolean(res.data?.enabled)); })
      .catch(() => { if (alive) setOpen(false); });
    return () => { alive = false; };
  }, []);
  return open;
}
