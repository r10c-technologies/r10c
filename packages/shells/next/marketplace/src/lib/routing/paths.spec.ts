import { describe, expect, it } from 'vitest';

import { storePaths } from './paths';

describe('storePaths', () => {
  it('builds locale-free paths — StoreLink adds the prefix', () => {
    expect(storePaths.home()).toBe('/');
    expect(storePaths.category('lighting')).toBe('/c/lighting');
    expect(storePaths.seller('vendor-casa-solano')).toBe(
      '/s/vendor-casa-solano',
    );
    expect(storePaths.seller('a/b')).toBe('/s/a%2Fb');
    expect(storePaths.offering('offering-1')).toBe('/p/offering-1');
    expect(storePaths.cart()).toBe('/cart');
    expect(storePaths.orderStatus('f 1')).toBe('/order/status/f%201');
    expect(storePaths.orderAccess()).toBe('/order/access');
    expect(storePaths.orderAccess({ failed: '1' })).toBe(
      '/order/access?failed=1',
    );
    expect(storePaths.orderFind()).toBe('/order/find');
    expect(storePaths.orderFindSent()).toBe('/order/find/sent');
    expect(storePaths.account()).toBe('/account');
    expect(storePaths.account({ linked: 'v-1' })).toBe('/account?linked=v-1');
    expect(storePaths.accountCredit('v 1')).toBe('/account/credit/v%201');
    expect(storePaths.accountLink({ v: 'v-1', t: 'a&b' })).toBe(
      '/account/link?v=v-1&t=a%26b',
    );
  });

  it('omits the query when there is no search term', () => {
    expect(storePaths.search()).toBe('/search');
  });

  // A term reaches this from a URL or a form field, so it is arbitrary text.
  it('encodes a search term', () => {
    expect(storePaths.search('lámpara & mesa')).toBe(
      '/search?q=l%C3%A1mpara%20%26%20mesa',
    );
  });
});

describe('the cart and the review step', () => {
  it('carries only what the page reads, and nothing about tenders (ADR 0076 §7)', () => {
    expect(storePaths.checkoutReview()).toBe('/cart/review');
    expect(storePaths.checkoutReview({ changed: '1' })).toBe(
      '/cart/review?changed=1',
    );
    expect(storePaths.cart()).toBe('/cart');
    expect(storePaths.cart({ added: 'o-1' })).toBe('/cart?added=o-1');
  });
});
