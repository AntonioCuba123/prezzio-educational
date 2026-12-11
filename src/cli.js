#!/usr/bin/env node
// CLI:
//   abs <price> [tolerance] [options]
//   abs sweep <min> <max> [--step N] [--runs N] [options]
require('./style').install();
require('./cli/main').run();
