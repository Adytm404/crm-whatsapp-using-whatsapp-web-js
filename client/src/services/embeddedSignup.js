// Meta Embedded Signup (Tech Provider onboarding) in the browser.
// Loads the Facebook JS SDK on demand, opens the signup popup and resolves with
// the authorization code plus the WABA / phone number the customer picked.
// The page's domain must be in the Meta app's "Allowed domains" and served over HTTPS.

let sdkPromise = null;

function loadSdk(appId, graphApiVersion) {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphApiVersion });
      resolve(window.FB);
    };
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error('Could not load the Facebook SDK (blocked by an ad blocker or offline?)'));
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

export async function launchEmbeddedSignup({ appId, configId, graphApiVersion, coexistence = false }) {
  if (!appId || !configId) throw new Error('Set the Meta App ID and Embedded Signup configuration ID first');
  const FB = await loadSdk(appId, graphApiVersion);

  return new Promise((resolve, reject) => {
    let session = null;
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      fn(value);
    };

    const onMessage = (event) => {
      if (!String(event.origin).endsWith('facebook.com')) return;
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;

      if (data.event === 'FINISH' || data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' || data.event === 'FINISH_ONLY_WABA') {
        session = {
          phoneNumberId: data.data?.phone_number_id || null,
          wabaId: data.data?.waba_id || null,
          businessId: data.data?.business_id || null,
          coexistence: data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
        };
      } else if (data.event === 'CANCEL') {
        finish(reject, new Error(`Signup was cancelled${data.data?.current_step ? ` at ${data.data.current_step}` : ''}`));
      } else if (data.event === 'ERROR') {
        finish(reject, new Error(data.data?.error_message || 'Embedded Signup reported an error'));
      }
    };
    window.addEventListener('message', onMessage);

    const extras = coexistence
      ? { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' }
      : { setup: {} };

    FB.login((response) => {
      const code = response?.authResponse?.code;
      if (!code) {
        finish(reject, new Error('Signup window closed before finishing'));
        return;
      }
      // The session message can land a moment after the login callback.
      const startedAt = Date.now();
      const waitForSession = () => {
        if (session || Date.now() - startedAt > 4000) {
          finish(resolve, { code, ...(session || {}) });
        } else {
          setTimeout(waitForSession, 150);
        }
      };
      waitForSession();
    }, {
      config_id: configId,
      response_type: 'code',
      override_default_response_type: true,
      extras
    });
  });
}

// Facebook Login for Business for Pages + Instagram (Messenger / Instagram DM
// channels). Uses its own configuration (pagesLoginConfigId) and resolves with
// the authorization code; the server trades it for the business token and
// lists the Pages it can manage.
export async function launchPagesLogin({ appId, configId, graphApiVersion }) {
  if (!appId || !configId) throw new Error('Set the Meta App ID and the Pages login configuration ID first');
  const FB = await loadSdk(appId, graphApiVersion);
  return new Promise((resolve, reject) => {
    FB.login((response) => {
      const code = response?.authResponse?.code;
      if (code) resolve({ code });
      else reject(new Error('Facebook login was closed before finishing'));
    }, {
      config_id: configId,
      response_type: 'code',
      override_default_response_type: true
    });
  });
}
