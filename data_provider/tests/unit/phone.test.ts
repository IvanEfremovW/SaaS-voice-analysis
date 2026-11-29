import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatPhone } from '#app/modules/data/call/phone.ts';

describe('formatPhone', () => {
  it('brings every way of writing a number to "+7 900 123 45-67"', () => {
    const written = [
      '+79001234567',
      '+7 900 123 45 67',
      '+7 900 123-45-67',
      '+7 (900) 123-45-67',
      '+7-900-123-45-67',
      '8 900 123 45 67',
      '8(900)123-45-67',
      '89001234567',
      '900 123-45-67', // without the country code: a Russian number
      '9001234567',
      '  +7.900.123.45.67  ',
    ];
    for (const phone of written) assert.equal(formatPhone(phone), '+7 900 123 45-67', phone);
  });

  it('keeps other country codes: the code is what comes before the last ten digits', () => {
    assert.equal(formatPhone('+1 212 555 0100'), '+1 212 555 01-00');
    assert.equal(formatPhone('+44 20 7946 0958'), '+44 207 946 09-58');
    assert.equal(formatPhone('+91 98765 43210'), '+91 987 654 32-10');
  });

  it('refuses what is not a phone number', () => {
    for (const phone of ['', 'позвоните мне', '+7 900 123', '12345', '+7 900 123 45 67 89 01', '0 900 123 45 67 1', '+7 900 123 45 6x', '+79001234567, доб. 12']) {
      assert.equal(formatPhone(phone), null, phone);
    }
  });
});
