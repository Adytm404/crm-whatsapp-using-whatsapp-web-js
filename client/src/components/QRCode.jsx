import React from 'react';

const QRCode = ({ qrUrl }) => {
  if (!qrUrl) return null;

  return (
    <div style={styles.container}>
      <div style={styles.qrWrapper}>
        <img src={qrUrl} alt="WhatsApp QR Code" style={styles.qrImage} />
        <div style={styles.scanText}>
          Use WhatsApp on your phone to scan this code
        </div>
      </div>
      <ol style={styles.instructions}>
        <li>Open WhatsApp on your phone</li>
        <li>Tap Menu <span style={{fontWeight: 'bold'}}>⋮</span> or Settings <span style={{fontWeight: 'bold'}}>⚙️</span></li>
        <li>Tap <span style={{fontWeight: 'bold'}}>Linked Devices</span></li>
        <li>Tap on <span style={{fontWeight: 'bold'}}>Link a Device</span></li>
        <li>Point your phone to this screen to capture the code</li>
      </ol>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '2rem'
  },
  qrWrapper: {
    backgroundColor: 'white',
    padding: '1.5rem',
    borderRadius: '16px',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
    marginBottom: '2rem',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1rem'
  },
  qrImage: {
    width: '260px',
    height: '260px',
    border: '1px solid var(--border-color)',
    borderRadius: '8px'
  },
  scanText: {
    color: 'var(--text-secondary)',
    fontSize: '0.875rem',
    fontWeight: 500
  },
  instructions: {
    margin: 0,
    padding: '0 0 0 1.5rem',
    color: 'var(--text-primary)',
    lineHeight: '2',
    maxWidth: '400px'
  }
};

export default QRCode;
