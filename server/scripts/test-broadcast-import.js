const http = require('http');

function requestJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:3001${pathname}`, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(new Error(`Invalid JSON from ${pathname}: ${data}`));
        }
      });
    }).on('error', reject);
  });
}

async function main() {
  const argDeviceId = process.argv[2];
  const devices = await requestJson('/api/device/list');
  const device = argDeviceId
    ? devices.find((item) => item.id === argDeviceId)
    : devices.find((item) => item.status === 'connected');

  if (!device) {
    throw new Error('No connected device found. Pass deviceId manually as the first argument.');
  }

  const debug = await requestJson(`/api/broadcast/import-session-debug?deviceId=${encodeURIComponent(device.id)}`);
  const suspicious = debug.items.filter((item) => item.resolvedNumber && item.chatId.includes('@lid'));
  const unresolved = debug.items.filter((item) => !item.resolvedNumber);

  console.log(`Device: ${device.name} (${device.id})`);
  console.log(`Total chats inspected: ${debug.total}`);
  console.log(`Resolved importable numbers: ${debug.resolved}`);
  console.log(`Unresolved chats: ${unresolved.length}`);
  console.log(`Resolved from @lid chats: ${suspicious.length}`);
  console.log('');
  console.log('Sample results:');
  console.log(JSON.stringify(debug.items.slice(0, 20), null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
