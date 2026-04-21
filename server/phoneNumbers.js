function extractDigits(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function normalizePhoneNumberCandidate(value) {
  let digits = extractDigits(value);
  if (!digits) {
    return null;
  }

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('620')) {
    digits = `62${digits.slice(3)}`;
  } else if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }

  if (!digits.startsWith('62')) {
    return null;
  }

  if (!/^62\d{8,13}$/.test(digits)) {
    return null;
  }

  return digits;
}

function extractPhoneNumbersFromText(value) {
  const text = String(value || '');
  const matches = text.match(/(\+?\d[\d\s().-]{7,}\d)/g) || [];
  const numbers = [];
  const seen = new Set();

  for (const match of matches) {
    const normalized = normalizePhoneNumberCandidate(match);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      numbers.push(normalized);
    }
  }

  return numbers;
}

function resolveWhatsAppContactNumber({ chatId, contactNumber, formattedNumber, textValues = [] }) {
  const textCandidates = textValues.flatMap((value) => extractPhoneNumbersFromText(value));
  for (const candidate of textCandidates) {
    const normalized = normalizePhoneNumberCandidate(candidate);
    if (normalized) {
      return normalized;
    }
  }

  const directCandidates = [contactNumber, formattedNumber, chatId];
  for (const candidate of directCandidates) {
    const normalized = normalizePhoneNumberCandidate(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function formatPhoneNumber(phoneNumber) {
  return phoneNumber ? `+${phoneNumber}` : null;
}

module.exports = {
  extractDigits,
  normalizePhoneNumberCandidate,
  extractPhoneNumbersFromText,
  resolveWhatsAppContactNumber,
  formatPhoneNumber
};
