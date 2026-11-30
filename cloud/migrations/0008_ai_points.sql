-- AI 點數: each AI event records how many points it used (one point is
-- roughly NT$1 of AI cost; src/site/aiPoints.js). Older rows stay NULL and
-- count as their feature's usual weight.
ALTER TABLE events ADD COLUMN points INTEGER;
