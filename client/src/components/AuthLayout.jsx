import React from 'react';
import { Link } from 'react-router-dom';
import { BsChatDotsFill, BsCheckAll } from 'react-icons/bs';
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
        <h2>Semua chat pelanggan dalam satu inbox, dibantu AI</h2>
        <p>Balas lebih cepat, catat setiap lead, dan kirim broadcast resmi dari nomor WhatsApp Business-mu.</p>

        <div className="mk-auth__chat" aria-hidden="true">
          <div className="mk-bubble mk-bubble--out">Kak, pesanan saya sudah dikirim?</div>
          <div className="mk-bubble mk-bubble--in">
            <span className="mk-bubble__tag">AI Assistant</span><br />
            Sudah kak, resi JNE 0812345 dikirim pagi ini 📦
          </div>
          <div className="mk-bubble mk-bubble--out">Wah cepat, makasih ya</div>
        </div>
      </div>

      <ul className="mk-auth__points">
        <li><BsCheckAll aria-hidden="true" />WhatsApp Cloud API resmi</li>
        <li><BsCheckAll aria-hidden="true" />Banyak nomor dalam satu inbox</li>
        <li><BsCheckAll aria-hidden="true" />AI Assistant dan auto-responder</li>
      </ul>
    </aside>

    <main className="mk-auth__main">
      {children}
    </main>
  </div>
);

export default AuthLayout;
