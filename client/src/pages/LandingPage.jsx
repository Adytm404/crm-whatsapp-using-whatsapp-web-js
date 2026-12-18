import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  BsChatDotsFill, BsCheckAll, BsChevronLeft, BsCameraVideo, BsTelephone, BsPlusLg, BsCamera, BsMicFill,
  BsReception4, BsWifi, BsBatteryFull, BsStickies, BsCalendarCheck, BsPeople, BsShop, BsBriefcase,
  BsArrowRight, BsDatabaseCheck, BsChevronDown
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

// Signature detail: proof that the AI looked the answer up in the shop's system.
function ToolChip({ delay, children }) {
  return (
    <span className="mk-toolchip" style={delay != null ? { animationDelay: `${delay}s` } : undefined}>
      <BsDatabaseCheck />{children}<BsCheckAll className="mk-toolchip__ok" />
    </span>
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
            <Msg side="out" time="09.12" read tail delay={0.2}>Kak, gamis navy ukuran L masih ada?</Msg>
            <ToolChip delay={0.7}>Cek stok · Gudang utama</ToolChip>
            <Msg side="in" time="09.12" tail delay={1.1}>Masih ada 3 kak, harganya Rp189.000. Mau saya buatkan pesanan?</Msg>
            <Msg side="out" time="09.13" read tail delay={1.9}>Boleh, kirim ke Malang ya</Msg>
            <ToolChip delay={2.4}>Hitung ongkir · JNE REG</ToolChip>
            <div className="mk-chat__typing" style={{ animationDelay: '2.8s' }}><span /><span /><span /></div>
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
        <ToolChip>Cek stok · Gudang utama</ToolChip>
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
    body: 'AI Assistant membalas dengan gaya bahasa tokomu dari knowledge base, siang maupun malam. Auto-responder kata kunci jalan duluan, AI mengambil sisanya.',
    points: ['Harga, jam buka, ongkir, kebijakan toko', 'Indikator “mengetik” sebelum membalas', 'Bot berhenti sendiri setelah admin membalas']
  },
  {
    key: 'inbox',
    title: 'Satu inbox untuk semua nomor',
    body: 'Hubungkan beberapa nomor WhatsApp Business. Tim membalas dari satu layar, dan setiap chat punya pemilik, tag, dan catatan internal.',
    points: ['Filter chat milikku, belum di-assign, belum dibaca', 'Balasan cepat dengan shortcut “/”', 'Status terkirim, dibaca, gagal'],
    flip: true
  },
  {
    key: 'pipeline',
    title: 'Pipeline penjualan yang mengisi sendiri',
    body: 'Setiap jam AI membaca percakapan dan memindahkan lead ke tahap yang tepat, dari pertanyaan pertama sampai closing.',
    points: ['Tahap pipeline bisa diatur', 'Klasifikasi otomatis setiap jam', 'Data pelanggan bisa diekspor']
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
  return null;
}

const FAQ = [
  ['Beneran nggak ada paket?', 'Beneran. Semua akun dapat fitur yang sama: inbox untuk banyak nomor, AI Assistant, auto-responder, broadcast resmi, pipeline, dan integrasi MCP saat rilis. Nggak ada tombol upgrade dan nggak ada fitur "khusus Pro".'],
  ['Apa itu MCP?', 'MCP (Model Context Protocol) adalah standar terbuka yang membuat AI bisa memakai aplikasi lain dengan aman, seperti colokan universal antara AI dan sistemmu. Banyak sistem toko online, kasir, dan database sudah atau sedang menyediakannya.'],
  ['Kapan integrasi MCP bisa dipakai?', 'Sedang kami siapkan. Gabung daftar tunggu, kami kabari saat sudah bisa dicoba. Inbox, AI Assistant dengan knowledge base, pipeline, dan broadcast sudah bisa dipakai sekarang.'],
  ['Sistem saya tidak punya MCP, bisa?', 'Bisa mulai dengan knowledge base teks dulu. Untuk data yang sering berubah seperti stok, ceritakan sistem yang kamu pakai saat gabung daftar tunggu.'],
  ['Bagaimana kalau AI salah jawab?', 'Kamu yang menentukan isi knowledge base dan jam aktif AI. Admin bisa mengambil alih percakapan kapan saja, dan bot berhenti sendiri setelah admin membalas.'],
  ['Apakah ini resmi dari WhatsApp?', 'Ya. Zenhosta memakai WhatsApp Business Platform (Cloud API) resmi dari Meta, bukan WhatsApp Web, jadi tidak perlu scan QR dan nomormu tidak berisiko diblokir karena aplikasi tidak resmi.']
];

export default function LandingPage() {
  const action = usePrimaryAction();

  useEffect(() => {
    const previous = document.title;
    document.title = 'Zenhosta CRM · CRM WhatsApp tanpa paket, semua fitur terbuka';
    return () => { document.title = previous; };
  }, []);

  return (
    <div className="mk">
      <Nav action={action} />

      <main>
        <section className="mk-wrap">
          <div className="mk-hero">
            <div>
              <a href="#fitur" className="mk-hero__eyebrow">
                <BsCheckAll className="mk-hero__tick" aria-hidden="true" />Tanpa paket · semua fitur terbuka<BsArrowRight />
              </a>
              <h1>Semua fitur terbuka. Cukup satu deposit</h1>
              <p>Di tempat lain, AI dan broadcast dikunci di paket mahal. Di Zenhosta, cukup isi deposit, lalu inbox, AI Assistant, broadcast resmi, dan pipeline langsung bisa dipakai semua. Nggak perlu milih paket, nggak ada upgrade.</p>
              <div className="mk-hero__actions">
                <ActionLink action={action} className="mk-btn mk-btn--green">{action.label} <BsArrowRight /></ActionLink>
                <a href="#fitur" className="mk-btn mk-btn--ghost">Lihat semua fitur</a>
              </div>
            </div>
            <HeroPhone />
          </div>
        </section>

        <section className="mk-section" id="untuk-siapa">
          <div className="mk-wrap">
            <div className="mk-head">
              <h2>Untuk bisnis yang jawabannya ada di sistem</h2>
            </div>
            <div className="mk-audience">
              <div className="mk-tile"><BsShop className="mk-tile__icon" /><h3>Toko online dan distributor</h3><p>“Ready kak?” dijawab dari stok gudang, bukan dari ingatan admin.</p></div>
              <div className="mk-tile"><BsCalendarCheck className="mk-tile__icon" /><h3>Klinik dan layanan</h3><p>Slot jadwal yang kosong diambil dari sistem booking-mu.</p></div>
              <div className="mk-tile"><BsBriefcase className="mk-tile__icon" /><h3>Properti dan otomotif</h3><p>Unit, harga, dan ketersediaan langsung dari daftar listing-mu.</p></div>
              <div className="mk-tile"><BsPeople className="mk-tile__icon" /><h3>Tim CS dan penjualan</h3><p>Beberapa nomor, banyak admin, satu AI yang tahu konteks pelanggan.</p></div>
            </div>
            <p className="mk-note">Belum punya sistem? AI tetap bisa menjawab dari knowledge base yang kamu isi.</p>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-panel">
            <div className="mk-head">
              <h2>Satu AI, dua sisi</h2>
            </div>
            <div className="mk-compare">
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk pelanggan</span>
                <h3>Membalas di WhatsApp</h3>
                <p>AI Assistant membalas pelanggan 24 jam dari nomor resmimu, dengan jawaban dari data bisnismu.</p>
                <ul className="mk-list">
                  <li><Tick />Harga, jam buka, dan ongkir dari knowledge base</li>
                  <li><Tick /><span>Stok dan status pesanan dari sistemmu <span className="mk-soon">Segera</span></span></li>
                  <li><Tick />Lead otomatis masuk ke pipeline</li>
                  <li><Tick />Berhenti sendiri saat admin mengambil alih</li>
                </ul>
                <div className="mk-tags"><span className="mk-tag">Toko online</span><span className="mk-tag">Klinik</span><span className="mk-tag">Properti</span></div>
              </div>
              <div className="mk-card">
                <span className="mk-card__kicker">Untuk timmu</span>
                <h3>Bekerja di dalam CRM</h3>
                <p>Satu inbox bersama untuk semua nomor dan admin, dengan AI yang bisa kamu tanya langsung.</p>
                <ul className="mk-list">
                  <li><Tick />Chat punya pemilik, tag, dan catatan internal</li>
                  <li><Tick />Balasan cepat dan template Meta</li>
                </ul>
                <div className="mk-ask">
                  <div className="mk-ask__head"><span className="mk-soon">Segera</span>Tanya AI dari dalam CRM</div>
                  <p className="mk-ask__q">Siapa saja lead yang belum dibalas sejak kemarin?</p>
                  <p className="mk-ask__q">Stok gamis navy tinggal berapa di semua gudang?</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mk-section--tight">
          <div className="mk-wrap mk-strip">
            <span><Tick /> Tanpa paket Basic/Pro</span>
            <span><Tick /> AI Assistant sudah termasuk</span>
            <span><Tick /> Broadcast resmi sudah termasuk</span>
            <span><Tick /> Semua fitur baru otomatis terbuka</span>
          </div>
        </section>

        <section className="mk-wrap">
          <div className="mk-statement">
            <h2>CRM lain menjual paket. <b>Di sini nggak ada yang dikunci. Satu deposit, semua fitur kebuka.</b></h2>
            <a href="#fitur" className="mk-link">Lihat semua fitur <BsArrowRight /></a>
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
                  <li><Tick />Saat rilis langsung terbuka untuk semua akun, bukan fitur tambahan berbayar</li>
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


        <section className="mk-section" id="fitur">
          <div className="mk-wrap">
            <div className="mk-head">
              <h2>Yang sudah bisa dipakai hari ini</h2>
              <p>Semua di bawah ini termasuk, untuk semua akun</p>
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
            <p className="mk-feature-more">Juga: broadcast template resmi dengan jadwal dan import CSV, auto-responder kata kunci, quick replies, dan backup harian.</p>
          </div>
        </section>

        <section className="mk-wrap" id="cara-kerja">
          <div className="mk-head">
            <h2>Cara kerjanya</h2>
          </div>
          <div className="mk-steps">
            <div className="mk-step"><div className="mk-step__num">1</div><h3>Hubungkan nomor WhatsApp</h3><p>Login dengan Facebook dan pilih nomor bisnismu lewat Embedded Signup resmi Meta.</p></div>
            <div className="mk-step"><div className="mk-step__num">2</div><h3>Hubungkan sistemmu <span className="mk-soon">Segera</span></h3><p>Tambahkan server MCP untuk stok, katalog, atau pesanan, lalu pilih aksi yang boleh dipakai AI. Sambil menunggu, isi knowledge base teks.</p></div>
            <div className="mk-step"><div className="mk-step__num">3</div><h3>AI mulai menjawab</h3><p>Pelanggan chat seperti biasa, AI mengecek data lalu membalas, dan timmu mengambil alih kapan saja.</p></div>
          </div>
          <p className="mk-how__note">Pelanggan langsung chat, kamu tetap pegang kendali penuh.</p>
        </section>

        <section className="mk-section" id="faq">
          <div className="mk-wrap">
            <div className="mk-head">
              <h2>Pertanyaan yang sering muncul</h2>
            </div>
            <div className="mk-faq">
              {FAQ.map(([q, a]) => (
                <details key={q}>
                  <summary>{q}<BsChevronDown aria-hidden="true" /></summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="mk-section mk-section--after">
          <div className="mk-wrap">
            <div className="mk-cta">
              <div>
                <h2>Siapkan AI yang paham produkmu</h2>
                <p className="mk-cta__lead">Mulai dengan fitur yang sudah ada hari ini, lalu hubungkan sistemmu saat integrasi MCP siap.</p>
                <ol>
                  <li>Hubungkan nomor WhatsApp Business resmi</li>
                  <li>Isi knowledge base untuk AI Assistant</li>
                  <li><a href={WAITLIST_LINK} target="_blank" rel="noopener noreferrer">Gabung daftar tunggu integrasi MCP</a></li>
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
              <p>CRM WhatsApp tanpa paket. Semua fitur, satu deposit. Berjalan di atas WhatsApp Business Platform resmi dari Meta.</p>
            </div>
            <div>
              <h4>Produk</h4>
              <a href="#fitur">Fitur</a>
              <a href="#untuk-siapa">Untuk siapa</a>
              <a href="#integrasi">Integrasi</a>
              <a href="#cara-kerja">Cara kerja</a>
              <a href="#faq">FAQ</a>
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
