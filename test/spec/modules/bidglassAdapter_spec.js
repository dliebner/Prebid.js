import { expect } from 'chai';
import { spec, getBidGlassReferer, getReferer } from 'modules/bidglassBidAdapter.js';
import { config } from 'src/config.js';
import { getHomePage } from 'src/activities/redactor.js';
import 'modules/allowActivities.js';

const PUB = 'https://pub.example';
const ADS = 'https://ads.example';
const MID = 'https://wrapper.example';

/**
 * Mock window chain, top first and Prebid's window last. Reading `location`, `document` or `context` of a frame
 * whose origin differs from Prebid's throws, as cross-origin access does in a browser.
 */
function mockFrames(frames) {
  const scriptOrigin = frames[frames.length - 1].origin;
  const mocks = frames.map((f, i) => {
    const mock = {};
    const guard = (value) => {
      if (f.origin !== scriptOrigin) throw new Error('SecurityError: cross-origin frame');
      return value;
    };
    const location = {
      href: f.href,
      protocol: new URL(f.href).protocol,
      ancestorOrigins: frames.slice(0, i).map(a => a.origin).reverse()
    };
    const document = { referrer: f.referrer ?? '' };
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

const TOP = [{ origin: PUB, href: `${PUB}/forum/thread-42?page=2` }];
const CROSS_ORIGIN_CHILD = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: ADS, href: `${ADS}/hb.html`, referrer: `${PUB}/forum/thread-42` }
];
const TWO_DEEP = [
  { origin: PUB, href: `${PUB}/forum/thread-42` },
  { origin: MID, href: `${MID}/wrap.html`, referrer: `${PUB}/` },
  { origin: ADS, href: `${ADS}/hb.html`, referrer: `${MID}/wrap.html` }
];

const REFERER_CASES = [
  ['top window', TOP, `${PUB}/forum/thread-42?page=2`],
  ['top window whose URL has a fragment', [{ origin: PUB, href: `${PUB}/forum/thread-42#post-9` }], `${PUB}/forum/thread-42#post-9`],
  ['same-origin child of top', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
  ], `${PUB}/forum/thread-42`],
  ['same-origin child of top whose URL has a fragment (the referrer has none)', [
    { origin: PUB, href: `${PUB}/forum/thread-42#post-9` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
  ], `${PUB}/forum/thread-42`],
  ['same-origin child of top after top changed its URL', [
    { origin: PUB, href: `${PUB}/forum/thread-43` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: `${PUB}/forum/thread-42` }
  ], `${PUB}/forum/thread-42`],
  ['same-origin child of top with no referrer', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/frame.html`, referrer: '' }
  ], ''],
  ['same-origin child of top that navigated itself', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/frame2.html`, referrer: `${PUB}/frame1.html` }
  ], `${PUB}/frame1.html`],
  ['cross-origin child of top with a full referrer', CROSS_ORIGIN_CHILD, `${PUB}/forum/thread-42`],
  ['cross-origin child of top with an origin-only referrer', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: ADS, href: `${ADS}/hb.html`, referrer: `${PUB}/` }
  ], `${PUB}/`],
  ['cross-origin child of top with no referrer', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: ADS, href: `${ADS}/hb.html`, referrer: '' }
  ], ''],
  ['AMP frame', [
    { origin: 'https://cdn.ampproject.org', href: 'https://cdn.ampproject.org/c/s/pub.example/amp/42' },
    { origin: ADS, href: `${ADS}/amp-frame.html`, referrer: 'https://cdn.ampproject.org/', context: { sourceUrl: `${PUB}/amp/42` } }
  ], 'https://cdn.ampproject.org/'],
  ['frame two levels deep, cross-origin', TWO_DEEP, null],
  ['frame two levels deep, same-origin', [
    { origin: PUB, href: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/a.html`, referrer: `${PUB}/forum/thread-42` },
    { origin: PUB, href: `${PUB}/b.html`, referrer: `${PUB}/a.html` }
  ], null],
  ['frame twelve levels deep', [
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

  describe('getBidGlassReferer', function () {
    REFERER_CASES.forEach(([name, frames, expected]) => {
      it(`returns ${JSON.stringify(expected)} for a ${name}`, function () {
        expect(getBidGlassReferer(mockFrames(frames))).to.equal(expected);
      });
    });
  });

  describe('ref', function () {
    const bidRequests = [{
      bidder: 'bidglass',
      params: { adUnitId: '3' },
      adUnitCode: 'bidglass-testunit',
      sizes: [[300, 250]],
      bidId: '30b31c1838de1e',
      bidderRequestId: '22edbae2733bf6',
      auctionId: '1d1a030790a475',
    }];
    const sentRef = (bidderRequest) => JSON.parse(spec.buildRequests(bidRequests, bidderRequest).data).ref;
    const exemptBidGlass = (componentName) => config.setConfig({
      allowActivities: {
        transmitPageDetail: {
          rules: [{ condition: (params) => params.componentName === componentName, allow: true }]
        }
      }
    });

    afterEach(function () {
      config.resetConfig();
    });

    it('is getBidGlassReferer of the window Prebid runs in', function () {
      expect(sentRef({ bidderCode: 'bidglass' })).to.equal(getBidGlassReferer(window));
    });

    it('does not take the page from bidderRequest.refererInfo', function () {
      const refererInfo = { page: `${PUB}/other`, topmostLocation: `${PUB}/other`, location: `${PUB}/other`, ref: `${PUB}/ref` };
      expect(sentRef({ bidderCode: 'bidglass', refererInfo })).to.equal(getBidGlassReferer(window));
    });

    it('ignores the pageUrl and maxNestedIframes settings', function () {
      config.setConfig({ pageUrl: `${PUB}/override`, maxNestedIframes: 1 });
      expect(sentRef({ bidderCode: 'bidglass' })).to.equal(getBidGlassReferer(window));
      REFERER_CASES.forEach(([, frames, expected]) => {
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(frames))).to.equal(expected);
      });
    });

    it('is unchanged in every frame layout when page detail is allowed', function () {
      REFERER_CASES.forEach(([, frames, expected]) => {
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(frames))).to.equal(expected);
      });
    });

    describe('when pageDetail.reduce denies transmitPageDetail', function () {
      beforeEach(function () {
        config.setConfig({ pageDetail: { reduce: true } });
      });

      it('is the home page when Prebid runs in the top window', function () {
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(TOP))).to.equal(`${PUB}/`);
      });

      it('is the home page of the referrer in a child of top', function () {
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(CROSS_ORIGIN_CHILD))).to.equal(`${PUB}/`);
      });

      it('stays null when nested deeper', function () {
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(TWO_DEEP))).to.equal(null);
      });

      it('is null when there is no referrer', function () {
        const frames = [CROSS_ORIGIN_CHILD[0], { ...CROSS_ORIGIN_CHILD[1], referrer: '' }];
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(frames))).to.equal(null);
      });

      it('is reduced in the request', function () {
        expect(sentRef({ bidderCode: 'bidglass' })).to.equal(getHomePage(getBidGlassReferer(window)));
      });

      it('is the full referer when the publisher exempts bidglass with allowActivities', function () {
        exemptBidGlass('bidglass');
        expect(getReferer({ bidderCode: 'bidglass' }, mockFrames(TOP))).to.equal(`${PUB}/forum/thread-42?page=2`);
        expect(sentRef({ bidderCode: 'bidglass' })).to.equal(getBidGlassReferer(window));
      });

      it('applies the exemption per bidder code, so the bg alias needs its own', function () {
        exemptBidGlass('bidglass');
        expect(getReferer({ bidderCode: 'bg' }, mockFrames(TOP))).to.equal(`${PUB}/`);
        exemptBidGlass('bg');
        expect(getReferer({ bidderCode: 'bg' }, mockFrames(TOP))).to.equal(`${PUB}/forum/thread-42?page=2`);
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
