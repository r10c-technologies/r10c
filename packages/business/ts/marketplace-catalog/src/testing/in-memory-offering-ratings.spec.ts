import { makeInMemoryOfferingRatings } from './in-memory-offering-ratings.js';
import { describeOfferingRatingsContract } from './offering-ratings.contract.js';

describeOfferingRatingsContract('in-memory', makeInMemoryOfferingRatings);
