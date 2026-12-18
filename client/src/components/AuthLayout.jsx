import React from 'react';
import { Link } from 'react-router-dom';
import { BsChatDotsFill } from 'react-icons/bs';
import '../styles/marketing.css';

// Shared split layout for /login and /register, matching the landing page style.
const AuthLayout = ({ topText, topLink, topLinkLabel, children }) => (
  <div className="mk mk-auth">
    <aside className="mk-auth__aside">
      <Link to="/" className="mk-logo">
        <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
      </Link>

      <div>
        <h2>Semua chat pelanggan, <em>satu inbox</em>, dibantu AI.</h2>
        <p>Balas lebih cepat, catat setiap lead, dan kirim broadcast resmi dari nomor WhatsApp Business-mu.</p>

        <div className="mk-auth__chat" aria-hidden="true">
          <div className="mk-bubble mk-bubble--in">Kak, pesanan saya sudah dikirim?</div>
          <div className="mk-bubble mk-bubble--out">
            <span className="mk-bubble__tag">AI Assistant</span><br />
            Sudah kak, resi JNE 0812345 dikirim pagi ini 📦
          </div>
          <div className="mk-bubble mk-bubble--in">Wah cepat, makasih ya!</div>
        </div>
      </div>

      <div className="mk-auth__points">
        <span>WhatsApp Cloud API resmi</span>
        <span>Multi-nomor</span>
        <span>AI Assistant</span>
      </div>
    </aside>

    <main className="mk-auth__main" style={{ position: 'relative' }}>
      {topLink && (
        <div className="mk-auth__top">
          {topText} <Link to={topLink}>{topLinkLabel}</Link>
        </div>
      )}
      {children}
    </main>
  </div>
);

export default AuthLayout;
