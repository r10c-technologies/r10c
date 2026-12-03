import { describeBuyerLinksContract } from './buyer-links.contract.js';
import { makeInMemoryBuyerLinks } from './in-memory-buyer-links.js';

describeBuyerLinksContract('the in-memory double', makeInMemoryBuyerLinks);
