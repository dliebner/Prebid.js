import { expect } from 'chai';
import { spec, getReferer } from 'modules/bidglassBidAdapter.js';
import { config } from 'src/config.js';
import { detectReferer } from 'src/refererDetection.js';
import { redactor, getHomePage } from 'src/activities/redactor.js';
import { activityParams } from 'src/activities/activityParams.js';
import { MODULE_TYPE_BIDDER } from 'src/activities/modules.js';
import { deepClone } from 'src/utils.js';
import 'modules/allowActivities.js';

const PUB = 'https://pub.example';
const ADS = 'https://ads.example';
const MID = 'https://wrapper.example';

/**
 * Mock window chain, top first and Prebid's window last. Reading `location`, `document` or `context` of a frame
 * whose origin differs from Prebid's throws, as cross-origin access does in a browser.
 */
function mockFrames(frames, { ancestorOrigins = true } = {}) {
  const scriptOrigin = frames[frames.length - 1].origin;
  const mocks = frames.map((f, i) => {
    const mock = {};
    const guard = (value) => {
      if (f.origin !== scriptOrigin) throw new Error('SecurityError: cross-origin frame');
      return value;
    };
    const location = { href: f.href, protocol: new URL(f.href).protocol };
    if (ancestorOrigins) location.ancestorOrigins = frames.slice(0, i).map(a => a.origin).reverse();
    const document = {
      referrer: f.referrer ?? '',
      querySelector: (selector) => (selector.includes('canonical') && f.canonical ? { href: f.canonical } : null)
    };
    Object.defineProperty(mock, 'location', { get: () => guard(location) });
    Object.defineProperty(mock, 'document', { get: () => guard(document) });
    Object.defineProperty(mock, 'context', { get: () => guard(f.context) });
    return mock;
  });
  mocks.forEach((mock, i) => {
    mock.top = mocks[0];
    mock.parent = mocks[Math.max(0, i - 1)];
    mock.self = mock;
  });
  return mocks[mocks.length - 1];
}

/** The bidder request an auction would give Bid Glass if Prebid ran in `win`. */
function bidderRequestFor(win, bidderCode = 'bidglass') {
  const refererInfo = redactor(activityParams(MODULE_TYPE_BIDDER, bidderCode)).refererInfo(deepClone(detectReferer(win)()));
  return { bidderCode, refererInfo };
}

/** `ref` as Bid Glass would receive it, with Prebid running in the innermost of `frames`. */
function refFor(frames, { firefox = false } = {}) {
  const win = mockFrames(frames, { ancestorOrigins: !firefox });
  return getReferer(bidderRequestFor(win), win);
}

const TOP = [{ origin: PUB, href: `${PUB}/forum/thread-42?page=2` }];
const SAME_ORIGIN_CHILD = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
];
const CROSS_ORIGIN_CHILD = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: ADS, href: `${ADS}/hb.html`, referrer: `${PUB}/forum/thread-42` }
];
const NO_REFERRER_CHILD = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: ADS, href: `${ADS}/hb.html`, referrer: '' }
];
const TWO_DEEP = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: MID, href: `${MID}/wrap.html`, referrer: `${PUB}/` },
  { origin: ADS, href: `${ADS}/hb.html`, referrer: `${MID}/wrap.html` }
];

// [description, frames, Bid Glass's referer for them, { config, firefox }]
const REFERER_CASES = [
  ['the top window', TOP, `${PUB}/forum/thread-42?page=2`],
  ['the top window, URL with a fragment', [{ origin: PUB, href: `${PUB}/forum/thread-42#post-9` }], `${PUB}/forum/thread-42#post-9`],
  ['the top window, with a canonical URL', [{ origin: PUB, href: `${PUB}/t/42?utm=x`, canonical: `${PUB}/t/42` }], `${PUB}/t/42?utm=x`],
  ['the top window, with pageUrl set', TOP, `${PUB}/forum/thread-42?page=2`, { config: { pageUrl: `${PUB}/override` } }],
  ['a same-origin child of top', SAME_ORIGIN_CHILD, `${PUB}/forum/thread-42`],
  ['a same-origin child of top whose URL has a fragment', [
    { origin: PUB, href: `${PUB}/forum/thread-42#post-9` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
  ], `${PUB}/forum/thread-42`],
  ['a same-origin child of top after top changed its URL', [
    { origin: PUB, href: `${PUB}/forum/thread-43` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
  ], `${PUB}/forum/thread-42`],
  ['a same-origin child of top with no referrer', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: '' }
  ], ''],
  ['a same-origin child of top that navigated itself', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/frame2.html`, referrer: `${PUB}/frame1.html` }
  ], `${PUB}/frame1.html`],
  ['a cross-origin child of top', CROSS_ORIGIN_CHILD, `${PUB}/forum/thread-42`],
  ['a cross-origin child of top, origin-only referrer', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: ADS, href: `${ADS}/hb.html`, referrer: `${PUB}/` }
  ], `${PUB}/`],
  ['a cross-origin child of top, with pageUrl set', CROSS_ORIGIN_CHILD, `${PUB}/forum/thread-42`, { config: { pageUrl: `${PUB}/override` } }],
  ['a cross-origin child of top with no referrer', NO_REFERRER_CHILD, ''],
  ['a cross-origin child of top with no referrer, in Firefox', NO_REFERRER_CHILD, '', { firefox: true }],
  ['an AMP frame', [
    { origin: 'https://cdn.ampproject.org', href: 'https://cdn.ampproject.org/c/s/pub.example/amp/42' },
    { origin: ADS, href: `${ADS}/amp-frame.html`, referrer: 'https://cdn.ampproject.org/', context: { sourceUrl: `${PUB}/amp/42` } }
  ], 'https://cdn.ampproject.org/'],
  ['a same-origin child of top, with maxNestedIframes: 1', SAME_ORIGIN_CHILD, `${PUB}/forum/thread-42`, { config: { maxNestedIframes: 1 } }],
  ['a cross-origin child of top, with maxNestedIframes: 1', CROSS_ORIGIN_CHILD, `${PUB}/forum/thread-42`, { config: { maxNestedIframes: 1 } }],
  ['a frame two levels deep', TWO_DEEP, null],
  ['a frame two levels deep, in Firefox', TWO_DEEP, null, { firefox: true }],
  ['a frame two levels deep, with maxNestedIframes: 2', TWO_DEEP, null, { config: { maxNestedIframes: 2 } }],
  ['a frame two levels deep, same-origin', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/a.html`, referrer: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/b.html`, referrer: `${PUB}/a.html` }
  ], null],
  ['a frame twelve levels deep', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    ...Array.from({ length: 12 }, (_, i) => ({ origin: ADS, href: `${ADS}/l${i}.html`, referrer: i ? `${ADS}/l${i - 1}.html` : `${PUB}/` }))
  ], null],
];

describe('Bid Glass Adapter', function () {
  describe('isBidRequestValid', function () {
    const bid = {
      'bidder': 'bidglass',
      'params': {
        'adUnitId': '3'
      },
      'adUnitCode': 'bidglass-testunit',
      'sizes': [[300, 250], [300, 600]],
      'bidId': '30b31c1838de1e',
      'bidderRequestId': '22edbae2733bf6',
      'auctionId': '1d1a030790a475',
    };

    it('should return true when required params found', function () {
      expect(spec.isBidRequestValid(bid)).to.equal(true);
    });

    it('should return false when required params are not passed', function () {
      const invalidBid = Object.assign({}, bid);
      delete invalidBid.params;
      invalidBid.params = {};
      expect(spec.isBidRequestValid(invalidBid)).to.equal(false);
    });
  });

  describe('buildRequests', function () {
    const bidRequests = [{
      'bidder': 'bidglass',
      'params': {
        'adUnitId': '3'
      },
      'adUnitCode': 'bidglass-testunit',
      'sizes': [[300, 250], [300, 600]],
      'bidId': '30b31c1838de1e',
      'bidderRequestId': '22edbae2733bf6',
      'auctionId': '1d1a030790a475',
    }];

    let request;
    before(function () {
      request = spec.buildRequests(bidRequests);
    });

    it('sends bid request to our endpoint via POST', function () {
      expect(request.method).to.equal('POST');
    });

    it('sets withCredentials to false', function () {
      expect(request.options.withCredentials).to.equal(false);
    });
  });

  describe('ref', function () {
    afterEach(function () {
      config.resetConfig();
    });

    it('is what getReferer returns for the bidder request', function () {
      const bidRequests = [{ bidder: 'bidglass', params: { adUnitId: '3' }, sizes: [[300, 250]], bidId: '30b31c1838de1e' }];
      const bidderRequest = bidderRequestFor(window);
      expect(JSON.parse(spec.buildRequests(bidRequests, bidderRequest).data).ref).to.equal(getReferer(bidderRequest, window));
    });

    describe('matches Bid Glass\'s referer definition', function () {
      REFERER_CASES.forEach(([name, frames, expected, { config: cfg, firefox } = {}]) => {
        it(`is ${JSON.stringify(expected)} in ${name}`, function () {
          if (cfg) config.setConfig(cfg);
          expect(refFor(frames, { firefox })).to.equal(expected);
        });
      });
    });

    describe('when the publisher denies transmitPageDetail', function () {
      beforeEach(function () {
        config.setConfig({ pageDetail: { reduce: true } });
      });

      REFERER_CASES.forEach(([name, frames, , { config: cfg, firefox } = {}]) => {
        it(`sends no more than a home page in ${name}`, function () {
          if (cfg) config.setConfig(cfg);
          const ref = refFor(frames, { firefox });
          expect(ref == null || ref === '' || ref === getHomePage(ref), `sent ${ref}`).to.equal(true);
        });
      });

      it('sends the full referer when the publisher exempts Bid Glass with allowActivities', function () {
        config.setConfig({
          allowActivities: {
            transmitPageDetail: { rules: [{ condition: ({ componentName }) => componentName === 'bidglass', allow: true }] }
          }
        });
        expect(refFor(TOP)).to.equal(`${PUB}/forum/thread-42?page=2`);
        expect(refFor(CROSS_ORIGIN_CHILD)).to.equal(`${PUB}/forum/thread-42`);
      });
    });
  });

  describe('interpretResponse', function () {
    let serverRequest, serverResponse;
    beforeEach(function () {
      serverRequest = {
        data: JSON.stringify({
          'reqId': '30b31c1838de1e',
          'gdprApplies': '1',
          'gdprConsent': 'BOJObISOJObISAABAAENAA4AAAAAo',
          'gppString': 'DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA',
          'gppSid': '7,8',
        })
      };
      serverResponse = {
        body: {
          'bidResponses': [{
            'ad': '<script src="https://bid.glass/hb-unit/999999.js?t=tokenstring&replaceme" async></script>',
            'cpm': '0.01',
            'creativeId': '-1',
            'width': '300',
            'height': '250',
            'requestId': '30b31c1838de1e',
            'meta': {
              'advertiserDomains': ['https://example.com']
            }
          }]
        }
      };
    });

    it('should get the correct bid response', function () {
      const expectedResponse = [{
        'requestId': '30b31c1838de1e',
        'cpm': 0.01,
        'width': 300,
        'height': 250,
        'creativeId': '-1',
        'dealId': null,
        'currency': 'USD',
        'mediaType': 'banner',
        'netRevenue': true,
        'ttl': 10,
        'ad': '<script src="https://bid.glass/hb-unit/999999.js?t=tokenstring&gdprApplies=1&gdprConsent=BOJObISOJObISAABAAENAA4AAAAAo&gppString=DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA&gppSid=7%2C8" async></script>',
        'meta': {
          'advertiserDomains': ['https://example.com']
        }
      }];

      const result = spec.interpretResponse(serverResponse, serverRequest);
      expect(result[0]).to.deep.equal(expectedResponse[0]);
    });

    it('handles empty bid response', function () {
      const response = {
        body: {
          'bidResponses': []
        }
      };
      const result = spec.interpretResponse(response, serverRequest);
      expect(result.length).to.equal(0);
    });
  });
});
