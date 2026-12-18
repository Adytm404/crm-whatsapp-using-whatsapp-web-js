import React from 'react';
import { Link } from 'react-router-dom';
import { BsChatDotsFill, BsCheckAll, BsDatabaseCheck } from 'react-icons/bs';
import '../styles/marketing.css';

// Shared split layout for /login and /register, in the landing page's system:
// quiet chrome, one green, and the double read-receipt tick as the bullet.
// On small screens the side panel collapses to the logo so the form comes first.
const AuthLayout = ({ children }) => (
  <div className="mk mk-auth">
    <aside className="mk-auth__aside">
      <Link to="/" className="mk-logo">
        <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
      </Link>

      <div className="mk-auth__story">
        <h2>CRM WhatsApp yang paham produkmu</h2>
        <p>Balas pelanggan dari satu inbox, catat setiap lead, dan siapkan AI yang menjawab dari data bisnismu.</p>

        <div className="mk-auth__chat" aria-hidden="true">
          <div className="mk-bubble mk-bubble--out">Kak, gamis navy ukuran L masih ada?</div>
          <span className="mk-toolchip"><BsDatabaseCheck />Cek stok · Gudang utama<BsCheckAll className="mk-toolchip__ok" /></span>
          <div className="mk-bubble mk-bubble--in">
            <span className="mk-bubble__tag">AI Assistant</span><br />
            Masih ada 3 kak, harganya Rp189.000. Mau saya buatkan pesanan?
          </div>
        </div>
      </div>

      <ul className="mk-auth__points">
        <li><BsCheckAll aria-hidden="true" />WhatsApp Cloud API resmi</li>
        <li><BsCheckAll aria-hidden="true" />Semua fitur terbuka, tanpa paket</li>
        <li><BsCheckAll aria-hidden="true" />Integrasi MCP ke sistem stok, segera</li>
      </ul>
    </aside>

    <main className="mk-auth__main">
      {children}
    </main>
  </div>
);

export default AuthLayout;
