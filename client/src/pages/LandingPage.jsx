import React from 'react';
import { Link } from 'react-router-dom';
import {
  BsWhatsapp, BsChatDotsFill, BsCheck, BsCheckAll, BsChevronLeft, BsCameraVideo, BsTelephone, BsPlusLg, BsCamera, BsMicFill, BsReception4, BsWifi, BsBatteryFull, BsStickies, BsRobot, BsCalendarCheck, BsPeople, BsShop, BsBriefcase, BsBuilding,
  BsMegaphone, BsKanban, BsShieldCheck, BsLightningCharge, BsBook, BsArrowRight, BsInboxes, BsPatchCheck
} from 'react-icons/bs';
import '../styles/marketing.css';

const Check = () => <span className="mk-check"><BsCheck /></span>;

const isLoggedIn = () => Boolean(localStorage.getItem('auth_token'));

function Nav() {
  return (
    <header className="mk-nav">
      <div className="mk-wrap mk-nav__inner">
        <Link to="/" className="mk-logo">
          <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
        </Link>
        <nav className="mk-nav__links" aria-label="Utama">
          <a href="#fitur">Fitur</a>
          <a href="#untuk-siapa">Untuk siapa</a>
          <a href="#cara-kerja">Cara kerja</a>
          <a href="/privacy">Privasi</a>
        </nav>
        <div className="mk-nav__cta">
          {isLoggedIn() ? (
            <Link to="/dashboard" className="mk-btn mk-btn--green">Buka Dashboard</Link>
          ) : (
            <>
              <Link to="/login" className="mk-btn mk-btn--outline">Masuk</Link>
              <Link to="/register" className="mk-btn mk-btn--green">Mulai Sekarang</Link>
            </>
          )}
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
        <span className="mk-float__icon" style={{ background: '#e7f6ee', color: '#0e6b47' }}><BsLightningCharge /></span>
        Dibalas AI dalam 4 detik
      </div>
      <div className="mk-float" style={{ right: '-4%', top: '22%' }}>
        <span className="mk-float__icon" style={{ background: '#fff4d6', color: '#a16207' }}><BsKanban /></span>
        Lead masuk tahap “Tertarik”
      </div>
    </div>
  );
}

const FEATURES = [
  {
    num: '01',
    title: 'Jawab pertanyaan otomatis',
    body: 'AI Assistant menjawab chat pelanggan berdasarkan pengetahuan bisnismu, siang maupun malam. Auto-responder kata kunci jalan duluan, AI mengambil sisanya.',
    points: ['Harga, stok, jam buka, ongkir', 'Indikator “mengetik” seperti admin sungguhan', 'Bisa diatur hari & jam aktifnya'],
    art: 'chat'
  },
  {
    num: '02',
    title: 'Satu inbox untuk semua nomor',
    body: 'Hubungkan beberapa nomor WhatsApp Business sekaligus. Tim membalas dari satu layar, lengkap dengan balasan cepat dan riwayat chat.',
    points: ['Multi-nomor dalam satu dashboard', 'Quick reply dengan shortcut “/”', 'Status terkirim, dibaca, gagal'],
    art: 'inbox',
    flip: true
  },
  {
    num: '03',
    title: 'Pipeline penjualan yang mengisi sendiri',
    body: 'Setiap jam, AI membaca percakapan dan memindahkan lead ke tahap yang tepat, dari pertanyaan pertama sampai closing.',
    points: ['Tahap pipeline bisa diatur', 'Klasifikasi otomatis per jam', 'Data pelanggan siap diekspor'],
    art: 'pipeline'
  },
  {
    num: '04',
    title: 'Broadcast resmi, tanpa trik WhatsApp Web',
    body: 'Kirim promo dan notifikasi lewat template yang disetujui Meta, dari API resmi. Jaga kualitas pesan supaya nomor bisnismu tetap sehat.',
    points: ['Template marketing & utility', 'Variabel personal per penerima', 'Progres pengiriman real-time'],
    art: 'broadcast',
    flip: true
  }
];

function FeatureArt({ type }) {
  if (type === 'chat') {
    return (
      <div className="mk-feature__art mk-art--navy">
        <div className="mk-bubble mk-bubble--in" style={{ maxWidth: '70%' }}>Jam buka toko sampai jam berapa ya?</div>
        <div className="mk-bubble mk-bubble--out" style={{ maxWidth: '75%' }}>
          <span className="mk-bubble__tag">AI Assistant</span><br />Kami buka setiap hari 08.00–21.00 WIB kak 😊
        </div>
        <div className="mk-bubble mk-bubble--in" style={{ maxWidth: '60%' }}>Bisa COD?</div>
        <div className="mk-bubble mk-bubble--out" style={{ maxWidth: '75%' }}>
          <span className="mk-bubble__tag">Auto-responder</span><br />Bisa kak, COD tersedia untuk area Malang Raya.
        </div>
      </div>
    );
  }
  if (type === 'inbox') {
    const rows = [
      ['Budi Santoso', 'Sudah ditransfer ya kak', 'mk-pill--green', 'Dibaca'],
      ['Sari (Reseller)', 'Minta katalog terbaru dong', 'mk-pill--amber', 'Baru'],
      ['Klinik Sehat', 'Jadwal hari Sabtu kosong?', 'mk-pill--blue', 'AI membalas']
    ];
    return (
      <div className="mk-feature__art mk-art--soft">
        {rows.map(([name, msg, pill, label]) => (
          <div className="mk-ui" key={name}>
            <div className="mk-ui__row">
              <span className="mk-ui__title">{name}</span>
              <span className={`mk-pill ${pill}`}>{label}</span>
            </div>
            <div className="mk-ui__muted" style={{ marginTop: '.25rem' }}>{msg}</div>
          </div>
        ))}
      </div>
    );
  }
  if (type === 'pipeline') {
    const cols = [
      ['Bertanya', '#60a5fa', ['Rina — ukuran', 'Doni — ongkir']],
      ['Tertarik', '#f59e0b', ['Sari — katalog', 'Andi — warna']],
      ['Closing', '#22c55e', ['Budi — lunas']]
    ];
    return (
      <div className="mk-feature__art mk-art--panel">
        <div className="mk-kanban">
          {cols.map(([title, color, cards]) => (
            <div className="mk-kanban__col" key={title}>
              <div className="mk-kanban__head"><span className="mk-kanban__dot" style={{ background: color }} />{title}</div>
              {cards.map((c) => <div className="mk-kanban__card" key={c}>{c}</div>)}
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="mk-feature__art mk-art--sky">
      <div className="mk-ui">
        <div className="mk-ui__row">
          <span className="mk-ui__title">promo_akhir_tahun</span>
          <span className="mk-pill mk-pill--green">Disetujui Meta</span>
        </div>
        <div className="mk-ui__muted" style={{ marginTop: '.35rem' }}>Halo {'{{1}}'}, diskon 30% khusus pelanggan setia berlaku sampai 31 Desember.</div>
      </div>
      <div className="mk-ui">
        <div className="mk-ui__row">
          <span className="mk-ui__title">Mengirim ke 1.240 pelanggan</span>
          <span className="mk-ui__muted">78%</span>
        </div>
        <div className="mk-progress"><span style={{ width: '78%' }} /></div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const primaryCta = isLoggedIn() ? '/dashboard' : '/register';

  return (
    <div className="mk">
      <Nav />

      <main>
        <section className="mk-wrap">
          <div className="mk-hero">
            <div>
              <span className="mk-hero__badge"><BsPatchCheck /> WhatsApp Business Platform resmi</span>
              <h1>Jangan biarkan pelanggan <em>menunggu</em> di WhatsApp</h1>
              <p>AI Assistant yang menjawab chat, mencatat lead, dan mengirim broadcast resmi, langsung dari nomor WhatsApp bisnismu.</p>
              <div className="mk-hero__actions">
                <Link to={primaryCta} className="mk-btn mk-btn--green">Mulai Sekarang <BsArrowRight /></Link>
                <a href="#cara-kerja" className="mk-btn mk-btn--ghost">Lihat cara kerjanya</a>
              </div>
            </div>
            <HeroPhone />
          </div>
          <div className="mk-chips">
            <div className="mk-chip"><span className="mk-chip__icon" style={{ background: '#fff0f0', color: '#e5484d' }}><BsRobot /></span>AI Assistant</div>
            <div className="mk-chip"><span className="mk-chip__icon" style={{ background: '#e7f6ee', color: '#0e6b47' }}><BsInboxes /></span>Shared Inbox</div>
            <div className="mk-chip"><span className="mk-chip__icon" style={{ background: '#fff4d6', color: '#a16207' }}><BsMegaphone /></span>Broadcast Resmi</div>
          </div>
        </section>

        <section className="mk-section" id="untuk-siapa">
          <div className="mk-wrap" style={{ textAlign: 'center' }}>
            <span className="mk-eyebrow">Untuk siapa</span>
            <h2 className="mk-section-title">Dibuat untuk bisnis yang hidup di WhatsApp</h2>
            <div className="mk-audience" style={{ textAlign: 'left' }}>
              <div className="mk-tile"><div className="mk-tile__icon"><BsShop /></div><h3>Toko online & UMKM</h3><p>Jawab stok, harga, dan ongkir tanpa admin begadang.</p></div>
              <div className="mk-tile"><div className="mk-tile__icon"><BsCalendarCheck /></div><h3>Klinik & layanan</h3><p>Terima pertanyaan jadwal dan kirim pengingat resmi.</p></div>
              <div className="mk-tile"><div className="mk-tile__icon"><BsBriefcase /></div><h3>Agensi & properti</h3><p>Kelola banyak lead dan pantau prosesnya di pipeline.</p></div>
              <div className="mk-tile"><div className="mk-tile__icon"><BsPeople /></div><h3>Tim CS & penjualan</h3><p>Satu inbox untuk beberapa nomor dan banyak admin.</p></div>
            </div>
            <p className="mk-center-note">Kalau bisnismu sudah ramai di WhatsApp, Zenhosta CRM <b>langsung cocok</b>.</p>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-panel">
            <div style={{ textAlign: 'center' }}>
              <span className="mk-eyebrow mk-eyebrow--blue">Dua cara pakai</span>
              <h2 className="mk-section-title">Otomatis saat ramai, tetap manusiawi saat perlu</h2>
            </div>
            <div className="mk-compare">
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk pelanggan</span>
                <h3>Mode Otomatis</h3>
                <p>AI dan auto-responder membalas pelanggan 24/7 dari nomor resmimu.</p>
                <ul className="mk-list">
                  <li><Check />Balas instan untuk pertanyaan umum</li>
                  <li><Check />Jawaban diambil dari knowledge base bisnismu</li>
                  <li><Check />Lead otomatis masuk ke pipeline</li>
                  <li><Check />Aktif di luar jam kerja</li>
                </ul>
                <div className="mk-tags"><span className="mk-tag">Toko online</span><span className="mk-tag">Klinik</span><span className="mk-tag">Properti</span></div>
              </div>
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk tim</span>
                <h3>Mode Tim</h3>
                <p>Admin mengambil alih percakapan penting dari satu inbox bersama.</p>
                <ul className="mk-list">
                  <li><Check />Inbox multi-nomor dan multi-admin</li>
                  <li><Check />Quick reply dan template Meta</li>
                  <li><Check />Riwayat chat & data pelanggan rapi</li>
                  <li><Check />Broadcast dengan laporan pengiriman</li>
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
            <span><BsLightningCharge /> Tanpa scan QR</span>
            <span><BsBuilding /> Multi-nomor dalam satu akun</span>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-banner">
            <div>
              <h2>Tanpa aplikasi baru. Tanpa sistem ribet.<b>Cukup WhatsApp, dengan AI di belakangnya.</b></h2>
              <a href="#fitur" className="mk-btn mk-btn--dark">Lihat fitur</a>
            </div>
            <div className="mk-banner__art" aria-hidden="true">
              <div className="mk-banner__circle"><div className="mk-banner__wa"><BsWhatsapp /></div></div>
            </div>
          </div>
        </section>

        <section className="mk-section" id="fitur">
          <div className="mk-wrap">
            <div style={{ textAlign: 'center' }}>
              <span className="mk-eyebrow mk-eyebrow--blue">Fitur utama</span>
              <h2 className="mk-section-title">Apa saja yang dikerjakan Zenhosta CRM?</h2>
            </div>
            {FEATURES.map((f) => (
              <div className={`mk-feature ${f.flip ? 'mk-feature--flip' : ''}`} key={f.num}>
                <FeatureArt type={f.art} />
                <div>
                  <div className="mk-feature__num">{f.num}</div>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                  <ul className="mk-list">{f.points.map((p) => <li key={p}><Check />{p}</li>)}</ul>
                  <p className="mk-feature__foot">Konsisten. Selalu siap.</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mk-wrap" id="cara-kerja">
          <div className="mk-how">
            <h2 className="mk-section-title">Bagaimana cara kerjanya?</h2>
            <div className="mk-steps">
              <div className="mk-step"><div className="mk-step__num">1</div><h3>Hubungkan nomor WhatsApp</h3><p>Login dengan Facebook dan pilih nomor bisnismu lewat Embedded Signup resmi Meta.</p></div>
              <div className="mk-step"><div className="mk-step__num">2</div><h3>Atur AI Assistant</h3><p>Isi knowledge base, auto-responder, dan tahap pipeline sesuai alur bisnismu.</p></div>
              <div className="mk-step"><div className="mk-step__num">3</div><h3>Mulai terima chat</h3><p>Pelanggan chat seperti biasa, AI membalas, tim mengambil alih kapan saja.</p></div>
            </div>
            <div className="mk-how__note"><BsCheck /> Pelanggan langsung chat, kamu tetap pegang kendali penuh.</div>
            <div style={{ marginTop: '1.6rem' }}>
              <Link to={primaryCta} className="mk-btn mk-btn--green">Mulai Sekarang</Link>
            </div>
          </div>
        </section>

        <section className="mk-section">
          <div className="mk-wrap">
            <div className="mk-cta">
              <div>
                <h2>Mulai dengan Zenhosta CRM</h2>
                <ul>
                  <li>Hubungkan nomor WhatsApp Business resmi</li>
                  <li>Aktifkan AI Assistant dalam hitungan menit</li>
                  <li>Kirim broadcast pertama dengan template Meta</li>
                </ul>
                <div className="mk-hero__actions">
                  <Link to={primaryCta} className="mk-btn mk-btn--white">Daftar sekarang</Link>
                  <Link to="/login" className="mk-btn mk-btn--ghost">Saya sudah punya akun</Link>
                </div>
              </div>
              <div className="mk-cta__art" aria-hidden="true"><BsBook /></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-wrap">
          <div className="mk-footer__grid">
            <div>
              <div className="mk-logo" style={{ color: '#fff', marginBottom: '.8rem' }}>
                <span className="mk-logo__mark"><BsChatDotsFill /></span> Zenhosta CRM
              </div>
              <p>CRM WhatsApp di atas WhatsApp Business Platform resmi dari Meta.</p>
            </div>
            <div>
              <h4>Produk</h4>
              <a href="#fitur">Fitur</a>
              <a href="#cara-kerja">Cara kerja</a>
              <Link to="/login">Masuk</Link>
            </div>
            <div>
              <h4>Solusi</h4>
              <a href="#untuk-siapa">Toko online</a>
              <a href="#untuk-siapa">Klinik & layanan</a>
              <a href="#untuk-siapa">Tim penjualan</a>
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
