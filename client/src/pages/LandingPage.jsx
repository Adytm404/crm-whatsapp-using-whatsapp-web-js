import React from 'react';
import { Link } from 'react-router-dom';
import {
  BsChatDotsFill, BsCheckAll, BsChevronLeft, BsCameraVideo, BsTelephone, BsPlusLg, BsCamera, BsMicFill,
  BsReception4, BsWifi, BsBatteryFull, BsStickies, BsCalendarCheck, BsPeople, BsShop, BsBriefcase,
  BsKanban, BsShieldCheck, BsLightningCharge, BsArrowRight, BsPatchCheck, BsQrCode, BsPhone, BsDatabaseCheck
} from 'react-icons/bs';
import { ACCESS_LINK, CONTACT_EMAIL, CONTACT_PHONE, WAITLIST_LINK, isLoggedIn, useRegistrationOpen } from '../utils/publicAccess';
import '../styles/marketing.css';

// Signature: the double read-receipt tick, used as the bullet of every list.
const Tick = () => <BsCheckAll className="mk-tick" aria-hidden="true" />;

// Self sign-up is off on most deployments, so the main call to action follows
// what a visitor can actually do: open the app, register, or ask for access.
function usePrimaryAction() {
  const registrationOpen = useRegistrationOpen();
  if (isLoggedIn()) return { label: 'Buka dashboard', to: '/dashboard' };
  if (registrationOpen) return { label: 'Daftar', to: '/register' };
  return { label: 'Minta akses', href: ACCESS_LINK };
}

function ActionLink({ action, className, children }) {
  if (action.to) return <Link to={action.to} className={className}>{children}</Link>;
  return <a href={action.href} className={className} target="_blank" rel="noopener noreferrer">{children}</a>;
}

function Nav({ action }) {
  return (
    <header className="mk-nav">
      <div className="mk-wrap mk-nav__inner">
        <Link to="/" className="mk-logo">
          <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
        </Link>
        <nav className="mk-nav__links" aria-label="Utama">
          <a href="#fitur">Fitur</a>
          <a href="#integrasi">Integrasi</a>
          <a href="#cara-kerja">Cara kerja</a>
          <a href="/privacy">Privasi</a>
        </nav>
        <div className="mk-nav__cta">
          {!isLoggedIn() && <Link to="/login" className="mk-nav__login">Masuk</Link>}
          <ActionLink action={action} className="mk-btn mk-btn--accent mk-btn--sm">{action.label}</ActionLink>
        </div>
      </div>
    </header>
  );
}

// Customer's phone: their own messages sit on the right (green), the shop's
// instant replies arrive on the left. Purely decorative, hidden from screen readers.
function Msg({ side, time, read, tail, delay, children }) {
  return (
    <div
      className={`mk-msg mk-msg--${side}${tail ? ' mk-msg--tail' : ''}`}
      style={{ animationDelay: `${delay}s` }}
    >
      {children}
      <span className="mk-msg__spacer" />
      <span className="mk-msg__meta">
        {time}
        {side === 'out' && <BsCheckAll className={read ? 'mk-msg__read' : ''} />}
      </span>
    </div>
  );
}

function HeroPhone() {
  return (
    <div className="mk-hero__visual">
      <div className="mk-device" aria-hidden="true">
        <span className="mk-device__btn mk-device__btn--action" />
        <span className="mk-device__btn mk-device__btn--vol-up" />
        <span className="mk-device__btn mk-device__btn--vol-down" />
        <span className="mk-device__btn mk-device__btn--power" />
        <div className="mk-device__screen">
          <div className="mk-device__island" />
          <div className="mk-device__status">
            <span>09.41</span>
            <span className="mk-device__status-icons"><BsReception4 /><BsWifi /><BsBatteryFull /></span>
          </div>

          <div className="mk-chat__head">
            <span className="mk-chat__back"><BsChevronLeft /><b>3</b></span>
            <span className="mk-chat__avatar">TK</span>
            <span className="mk-chat__who">
              <span className="mk-chat__name">Toko Kirana</span>
              <span className="mk-chat__state">mengetik…</span>
            </span>
            <span className="mk-chat__actions"><BsCameraVideo /><BsTelephone /></span>
          </div>

          <div className="mk-chat__body">
            <span className="mk-chat__day">Hari ini</span>
            <Msg side="out" time="09.12" read tail delay={0.2}>Halo kak, gamis ukuran L masih ada?</Msg>
            <Msg side="in" time="09.12" tail delay={0.9}>Masih ada kak 😊 Ukuran L tersedia 3 warna: navy, sage, dan maroon.</Msg>
            <Msg side="in" time="09.12" delay={1.3}>Mau saya kirimkan foto warnanya?</Msg>
            <Msg side="out" time="09.13" read tail delay={2.1}>Boleh, yang sage ya 🙏</Msg>
            <div className="mk-chat__typing" style={{ animationDelay: '2.7s' }}><span /><span /><span /></div>
          </div>

          <div className="mk-chat__composer">
            <BsPlusLg className="mk-chat__icon" />
            <span className="mk-chat__input">Ketik pesan<BsStickies /></span>
            <BsCamera className="mk-chat__icon" />
            <span className="mk-chat__mic"><BsMicFill /></span>
          </div>
          <span className="mk-device__home" />
        </div>
      </div>
      <div className="mk-float" style={{ left: '-2%', top: '38%' }}>
        <span className="mk-float__icon"><BsLightningCharge /></span>
        Dibalas AI dalam 4 detik
      </div>
      <div className="mk-float" style={{ right: '-4%', top: '22%' }}>
        <span className="mk-float__icon"><BsKanban /></span>
        Lead masuk tahap “Tertarik”
      </div>
    </div>
  );
}

// MCP integration: not released yet, shown as a preview with a waitlist.
const CONNECTIONS = [
  ['Stok gudang', 'Cek stok', 'Terhubung'],
  ['Katalog toko', 'Cari produk, harga', 'Terhubung'],
  ['Pesanan dan resi', 'Status pesanan', 'Hanya baca']
];

function IntegrationArt() {
  return (
    <div className="mk-feature__art mk-integrate__art" aria-hidden="true">
      <span className="mk-integrate__caption">Pratinjau</span>
      <div className="mk-ui">
        <div className="mk-ui__row"><span className="mk-ui__title">Koneksi MCP</span><span className="mk-ui__time">3 sistem</span></div>
        <ul className="mk-conn">
          {CONNECTIONS.map(([name, tool, state]) => (
            <li key={name}>
              <span className="mk-kanban__dot mk-kanban__dot--on" />
              <span className="mk-conn__name">{name}</span>
              <span className="mk-ui__muted">{tool}</span>
              <span className="mk-conn__state">{state}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mk-integrate__chat">
        <div className="mk-bubble mk-bubble--out">Kak, gamis navy ukuran L masih ada?</div>
        <span className="mk-toolchip"><BsDatabaseCheck />Cek stok · Gudang utama<BsCheckAll className="mk-toolchip__ok" /></span>
        <div className="mk-bubble mk-bubble--in">
          <span className="mk-bubble__tag">AI Assistant</span><br />Masih ada 3 kak, harganya Rp189.000. Mau saya buatkan pesanan?
        </div>
      </div>
    </div>
  );
}

const FEATURES = [
  {
    key: 'chat',
    title: 'Jawab pertanyaan otomatis',
    body: 'AI Assistant menjawab chat pelanggan dari knowledge base bisnismu, siang maupun malam. Auto-responder kata kunci jalan duluan, AI mengambil sisanya.',
    points: ['Harga, stok, jam buka, ongkir', 'Indikator “mengetik” sebelum membalas', 'Hari dan jam aktif bisa diatur']
  },
  {
    key: 'inbox',
    title: 'Satu inbox untuk semua nomor',
    body: 'Hubungkan beberapa nomor WhatsApp Business. Tim membalas dari satu layar, lengkap dengan balasan cepat dan riwayat chat.',
    points: ['Banyak nomor dalam satu dashboard', 'Balasan cepat dengan shortcut “/”', 'Status terkirim, dibaca, gagal'],
    flip: true
  },
  {
    key: 'pipeline',
    title: 'Pipeline penjualan yang mengisi sendiri',
    body: 'Setiap jam AI membaca percakapan dan memindahkan lead ke tahap yang tepat, dari pertanyaan pertama sampai closing.',
    points: ['Tahap pipeline bisa diatur', 'Klasifikasi otomatis setiap jam', 'Data pelanggan bisa diekspor']
  },
  {
    key: 'broadcast',
    title: 'Broadcast resmi, tanpa trik WhatsApp Web',
    body: 'Kirim promo dan notifikasi lewat template yang disetujui Meta, dari API resmi. Jaga kualitas pesan supaya nomor bisnismu tetap sehat.',
    points: ['Template marketing dan utility', 'Variabel per penerima', 'Progres pengiriman langsung terlihat'],
    flip: true
  }
];

function FeatureArt({ type }) {
  if (type === 'chat') {
    return (
      <div className="mk-feature__art mk-art--chat" aria-hidden="true">
        <div className="mk-bubble mk-bubble--out" style={{ maxWidth: '72%' }}>Jam buka toko sampai jam berapa ya?</div>
        <div className="mk-bubble mk-bubble--in" style={{ maxWidth: '78%' }}>
          <span className="mk-bubble__tag">AI Assistant</span><br />Kami buka setiap hari 08.00–21.00 WIB kak 😊
        </div>
        <div className="mk-bubble mk-bubble--out" style={{ maxWidth: '60%' }}>Bisa COD?</div>
        <div className="mk-bubble mk-bubble--in" style={{ maxWidth: '78%' }}>
          <span className="mk-bubble__tag">Auto-responder</span><br />Bisa kak, COD tersedia untuk area Malang Raya.
        </div>
      </div>
    );
  }
  if (type === 'inbox') {
    const rows = [
      ['Budi Santoso', 'Sudah ditransfer ya kak', '10.24', <span className="mk-ui__state"><BsCheckAll />Dibaca</span>],
      ['Sari (Reseller)', 'Minta katalog terbaru dong', '10.19', <span className="mk-unread">2</span>],
      ['Klinik Sehat', 'Jadwal hari Sabtu kosong?', '10.07', <span className="mk-ui__state">AI membalas</span>]
    ];
    return (
      <div className="mk-feature__art" aria-hidden="true">
        {rows.map(([name, msg, time, state]) => (
          <div className="mk-ui" key={name}>
            <div className="mk-ui__row">
              <span className="mk-ui__title">{name}</span>
              <span className="mk-ui__time">{time}</span>
            </div>
            <div className="mk-ui__row" style={{ marginTop: 4 }}>
              <span className="mk-ui__muted">{msg}</span>
              {state}
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (type === 'pipeline') {
    const cols = [
      ['Bertanya', false, ['Rina · ukuran', 'Doni · ongkir']],
      ['Tertarik', false, ['Sari · katalog', 'Andi · warna']],
      ['Closing', true, ['Budi · lunas']]
    ];
    return (
      <div className="mk-feature__art" aria-hidden="true">
        <div className="mk-kanban">
          {cols.map(([title, on, cards]) => (
            <div className="mk-kanban__col" key={title}>
              <div className="mk-kanban__head">
                <span className={`mk-kanban__dot${on ? ' mk-kanban__dot--on' : ''}`} />{title}
                <span className="mk-kanban__count">{cards.length}</span>
              </div>
              {cards.map((c) => <div className="mk-kanban__card" key={c}>{c}</div>)}
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="mk-feature__art" aria-hidden="true">
      <div className="mk-ui">
        <div className="mk-ui__row">
          <span className="mk-ui__title">promo_akhir_tahun</span>
          <span className="mk-ui__state">Disetujui Meta</span>
        </div>
        <div className="mk-ui__muted" style={{ marginTop: 4 }}>Halo {'{{1}}'}, diskon 30% khusus pelanggan setia berlaku sampai 31 Desember.</div>
      </div>
      <div className="mk-ui">
        <div className="mk-ui__row">
          <span className="mk-ui__title">Terkirim ke 967 dari 1.240 pelanggan</span>
          <span className="mk-ui__time">78%</span>
        </div>
        <div className="mk-progress"><span style={{ width: '78%' }} /></div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const action = usePrimaryAction();

  return (
    <div className="mk">
      <Nav action={action} />

      <main>
        <section className="mk-wrap">
          <div className="mk-hero">
            <div>
              <h1>Jangan biarkan pelanggan menunggu di WhatsApp</h1>
              <p>AI Assistant menjawab chat, mencatat lead ke pipeline, dan mengirim broadcast resmi dari nomor WhatsApp bisnismu.</p>
              <div className="mk-hero__actions">
                <ActionLink action={action} className="mk-btn mk-btn--green">{action.label} <BsArrowRight /></ActionLink>
                <a href="#cara-kerja" className="mk-btn mk-btn--ghost">Lihat cara kerjanya</a>
              </div>
            </div>
            <HeroPhone />
          </div>
        </section>

        <section className="mk-section" id="untuk-siapa">
          <div className="mk-wrap">
            <div className="mk-head">
              <h2>Dibuat untuk bisnis yang hidup di WhatsApp</h2>
            </div>
            <div className="mk-audience">
              <div className="mk-tile"><BsShop className="mk-tile__icon" /><h3>Toko online dan UMKM</h3><p>Jawab stok, harga, dan ongkir tanpa admin begadang.</p></div>
              <div className="mk-tile"><BsCalendarCheck className="mk-tile__icon" /><h3>Klinik dan layanan</h3><p>Terima pertanyaan jadwal dan kirim pengingat resmi.</p></div>
              <div className="mk-tile"><BsBriefcase className="mk-tile__icon" /><h3>Agensi dan properti</h3><p>Kelola banyak lead dan pantau prosesnya di pipeline.</p></div>
              <div className="mk-tile"><BsPeople className="mk-tile__icon" /><h3>Tim CS dan penjualan</h3><p>Satu inbox untuk beberapa nomor dan banyak admin.</p></div>
            </div>
            <p className="mk-note">Kalau bisnismu sudah ramai di WhatsApp, Zenhosta CRM langsung cocok.</p>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-panel">
            <div className="mk-head">
              <h2>Otomatis saat ramai, tetap manusiawi saat perlu</h2>
            </div>
            <div className="mk-compare">
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk pelanggan</span>
                <h3>Mode otomatis</h3>
                <p>AI dan auto-responder membalas pelanggan 24/7 dari nomor resmimu.</p>
                <ul className="mk-list">
                  <li><Tick />Balas instan untuk pertanyaan umum</li>
                  <li><Tick />Jawaban diambil dari knowledge base bisnismu</li>
                  <li><Tick />Lead otomatis masuk ke pipeline</li>
                  <li><Tick />Aktif di luar jam kerja</li>
                </ul>
                <div className="mk-tags"><span className="mk-tag">Toko online</span><span className="mk-tag">Klinik</span><span className="mk-tag">Properti</span></div>
              </div>
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk tim</span>
                <h3>Mode tim</h3>
                <p>Admin mengambil alih percakapan penting dari satu inbox bersama.</p>
                <ul className="mk-list">
                  <li><Tick />Inbox untuk banyak nomor dan banyak admin</li>
                  <li><Tick />Balasan cepat dan template Meta</li>
                  <li><Tick />Riwayat chat dan data pelanggan tersimpan rapi</li>
                  <li><Tick />Broadcast dengan laporan pengiriman</li>
                </ul>
                <div className="mk-tags"><span className="mk-tag">CS</span><span className="mk-tag">Sales</span><span className="mk-tag">Reseller</span></div>
              </div>
            </div>
          </div>
        </section>

        <section className="mk-section--tight">
          <div className="mk-wrap mk-strip">
            <span><BsShieldCheck /> WhatsApp Cloud API resmi</span>
            <span><BsPatchCheck /> Bisnis terverifikasi Meta</span>
            <span><BsQrCode /> Tanpa scan QR</span>
            <span><BsPhone /> Banyak nomor dalam satu akun</span>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-statement">
            <h2>Tanpa aplikasi baru, tanpa sistem ribet. <b>Pelanggan tetap chat lewat WhatsApp, AI membantu di belakangnya.</b></h2>
            <a href="#fitur" className="mk-link">Lihat fitur <BsArrowRight /></a>
          </div>
        </section>

        <section className="mk-section" id="fitur">
          <div className="mk-wrap">
            <div className="mk-head">
              <h2>Apa saja yang dikerjakan Zenhosta CRM</h2>
            </div>
            {FEATURES.map((f) => (
              <div className={`mk-feature${f.flip ? ' mk-feature--flip' : ''}`} key={f.key}>
                <FeatureArt type={f.key} />
                <div>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                  <ul className="mk-list">{f.points.map((p) => <li key={p}><Tick />{p}</li>)}</ul>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mk-wrap mk-integrate" id="integrasi">
          <div className="mk-panel">
            <div className="mk-feature">
              <div>
                <span className="mk-soon">Segera</span>
                <h2 className="mk-integrate__title">Hubungkan sistem bisnismu, AI menjawab dari datanya</h2>
                <p>
                  Kami sedang menyiapkan koneksi lewat MCP (Model Context Protocol), standar terbuka untuk menghubungkan AI ke aplikasi lain.
                  Nantinya AI Assistant bisa mengecek stok, katalog, dan status pesanan langsung dari sistemmu sebelum membalas pelanggan.
                </p>
                <ul className="mk-list">
                  <li><Tick />Kamu yang memilih aksinya: cek stok boleh, ubah harga tidak</li>
                  <li><Tick />Setiap pengecekan data tercatat dan bisa dilihat</li>
                  <li><Tick />Koneksi bisa dicabut kapan saja dari Settings</li>
                </ul>
                <div className="mk-integrate__cta">
                  <a href={WAITLIST_LINK} target="_blank" rel="noopener noreferrer" className="mk-btn mk-btn--accent">Gabung daftar tunggu <BsArrowRight /></a>
                  <span className="mk-ui__muted">Kami kabari saat koneksi MCP siap dicoba</span>
                </div>
              </div>
              <IntegrationArt />
            </div>
          </div>
        </section>

        <section className="mk-wrap" id="cara-kerja">
          <div className="mk-head">
            <h2>Cara kerjanya</h2>
          </div>
          <div className="mk-steps">
            <div className="mk-step"><div className="mk-step__num">1</div><h3>Hubungkan nomor WhatsApp</h3><p>Login dengan Facebook dan pilih nomor bisnismu lewat Embedded Signup resmi Meta.</p></div>
            <div className="mk-step"><div className="mk-step__num">2</div><h3>Atur AI Assistant</h3><p>Isi knowledge base, auto-responder, dan tahap pipeline sesuai alur bisnismu.</p></div>
            <div className="mk-step"><div className="mk-step__num">3</div><h3>Mulai terima chat</h3><p>Pelanggan chat seperti biasa, AI membalas, tim mengambil alih kapan saja.</p></div>
          </div>
          <p className="mk-how__note">Pelanggan langsung chat, kamu tetap pegang kendali penuh.</p>
        </section>

        <section className="mk-section">
          <div className="mk-wrap">
            <div className="mk-cta">
              <div>
                <h2>Mulai dengan Zenhosta CRM</h2>
                <ol>
                  <li>Hubungkan nomor WhatsApp Business resmi</li>
                  <li>Isi knowledge base untuk AI Assistant</li>
                  <li>Kirim broadcast pertama dengan template Meta</li>
                </ol>
                <div className="mk-hero__actions" style={{ marginTop: 32 }}>
                  <ActionLink action={action} className="mk-btn mk-btn--accent">{action.label} <BsArrowRight /></ActionLink>
                  {!isLoggedIn() && <Link to="/login" className="mk-btn mk-btn--quiet">Masuk</Link>}
                </div>
              </div>
              <div className="mk-cta__contact">
                Lebih suka bicara dulu?<br />
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a><br />
                <a href={ACCESS_LINK} target="_blank" rel="noopener noreferrer">{CONTACT_PHONE}</a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-wrap">
          <div className="mk-footer__grid">
            <div>
              <div className="mk-logo">
                <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
              </div>
              <p>CRM WhatsApp di atas WhatsApp Business Platform resmi dari Meta.</p>
            </div>
            <div>
              <h4>Produk</h4>
              <a href="#fitur">Fitur</a>
              <a href="#untuk-siapa">Untuk siapa</a>
              <a href="#integrasi">Integrasi</a>
              <a href="#cara-kerja">Cara kerja</a>
              <Link to="/login">Masuk</Link>
            </div>
            <div>
              <h4>Kontak</h4>
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              <a href={ACCESS_LINK} target="_blank" rel="noopener noreferrer">{CONTACT_PHONE}</a>
            </div>
            <div>
              <h4>Legal</h4>
              <a href="/privacy">Kebijakan Privasi</a>
              <a href="/data-deletion">Penghapusan Data</a>
            </div>
          </div>
          <div className="mk-footer__bottom">
            <span>© {new Date().getFullYear()} CV Pengembang Ekosistem Pintar</span>
            <span>WhatsApp adalah merek dagang Meta Platforms, Inc.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
