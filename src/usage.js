// The help text of `abs --help`. Keep docs/reference.md in sync (npm test checks it).
const USAGE = `Usage: abs <price> | abs <command> [options]

COMMANDS
  abs <price> [tolerance] [options]            Evaluate one price
  abs sweep <min> <max> [--step N] [--runs N]  Sweep a price range and mark the optimum
  abs check <price> --buyers N --total M       Does the simulation agree with what really happened?
  abs impact <price> --features "A,B"          Which feature would add (or lose) the most buyers?
  abs learn [min max] --observed "49:31/200"   Learn how much customers really pay from real results (Bayesian)
  abs experiment <min> <max>                   How many visitors does it take to find the best price by testing it?
  abs practice [n]                             Learn by doing: 8 guided lessons that run real commands

THE CUSTOMERS: WHAT THEY WOULD PAY
  --wtp MIN,MAX                      range of what your customers would pay (default 30,80)
  --wtp-file FILE.csv                observed WTP responses (one number per line, or a CSV column)
  --wtp-col NAME|N                   which CSV column holds the WTP (name or 1-based index)
  --smooth                           smooth the observed WTP distribution (helps with small samples)
  --distribution uniform|lognormal|segmented   shape of the WTP distribution (default: uniform)
  --wtp-grid "MIN,MAX;MIN,MAX;..."   (sweep) run the sweep under several WTP ranges and find the price that holds up
  --survey gabor-granger|van-westendorp   (with --wtp-file) the file is a pricing survey, not a list of WTP answers

FEATURES
  --features "Feature A,Feature B"   features you offer (if omitted, only price is evaluated)
  --feature-weights "Feature A=3,Feature B=1"   how much each feature matters (default 1 each); coverage is weighted
  --must-have "Feature A,Feature B"   deal-breakers: whoever needs one you do not offer never buys (needs --features)
  --tolerance-pct N                  "maybe" band as a % over each customer's WTP (15 = they hesitate up to 15% above it); replaces [tolerance]
  --wtp-by-coverage                  value the product at WTP x coverage: covering half of what they need makes it worth half (needs --features)

COMPETITION
  --switching-cost N                 cost for someone who uses an alternative today to move to yours (adds to the price they face)
  --incumbent-share S                fraction (0-1) who use an alternative today (default 1 once --switching-cost is set)
  --incumbent-price N                what they stop paying for the alternative if they switch (lowers the price they face)

YOUR BUSINESS
  --cost N                           unit cost: shows expected profit
  --fixed-cost N                     fixed launch/operating cost: adds break-even units
  --market-size N                    number of potential customers: adds expected buyers and net profit
  --churn R                          monthly share of customers lost (0-1): turns on the lifetime model (LTV, payback)
  --horizon MONTHS                   months counted for the lifetime value (default 12; needs --churn)
  --discount R                       monthly discount rate for the lifetime value (default 0; needs --churn)
  --cac N                            acquisition cost per buyer: adds LTV/CAC and the payback period (needs --churn)

FOR ONE COMMAND
  --buyers N --total M   (check) real result at <price>: N bought out of M who were offered it
  --observed "P:BUYERS/TOTAL,..."    (learn) real results: at price P, BUYERS of TOTAL people bought
  --prior-sd S                       (learn) how unsure you are about your WTP assumption: standard deviation of its log (default 0.5)
  --visitors N                       (experiment) people who see one price each (default 2000)
  --strategies a,b                   (experiment) thompson, epsilon-greedy, ab-test (default: all three)
  --epsilon E  --test-share S        (experiment) random share of epsilon-greedy (0.1); share of visitors in the A/B test phase (0.25)

RUN AND OUTPUT
  --seed N                           seed (reproducible result)
  --runs N                           simulation runs: with N > 1 reports P10/P50/P90 (default: 1; sweep: 100)
  --agents N                         agents per simulated cohort (default: 30; more agents = steadier results, slower)
  --config FILE.json                 read options (and market segments) from a JSON file; flags override it
  --format table|json|csv            output format (default: table)

  --no-color                         plain text, no green (also: NO_COLOR=1; it is already plain when piped or with --format json/csv)

EXAMPLES
  abs 49
  abs 49 20
  abs 150 --wtp 100,300        # customers who would pay between $100 and $300
  abs 49 --cost 20             # with a $20 unit cost: shows expected profit
  abs 49 --features "Feature A,Feature B" --seed 42
  abs 49 --features "Feature A,Feature B" --must-have "Feature A" --feature-weights "Feature B=3"   # weigh the features
  abs sweep 20 100 --cost 20   # price curve and optimal price by revenue and by profit
  abs sweep 5 15 --wtp-file survey.csv --cost 3   # use real survey answers instead of an assumed range
  abs 49 --runs 200 --cost 20 --seed 1            # P10/P50/P90 across 200 simulated cohorts
  abs 49 --cost 20 --fixed-cost 5000 --market-size 1000   # break-even units and net profit
  abs sweep 20 100 --cost 20 --format csv > sweep.csv
  abs 49 --distribution lognormal --wtp 20,100    # right-skewed WTP: --wtp is the 5th-95th percentile
  abs sweep 4 18 --cost 3 --wtp-grid "6,12;5,15;4,18"   # which price survives a wrong WTP assumption?
  abs survey van-westendorp answers.csv         # classic price points from a Van Westendorp survey
  abs sweep 20 80 --wtp-file gg.csv --survey gabor-granger --cost 5   # simulate from a Gabor-Granger survey
  abs 29 --cost 6 --churn 0.05 --cac 80 --market-size 5000 --fixed-cost 20000   # subscription: LTV, payback, net profit over 12 months
  abs 49 --switching-cost 20 --incumbent-share 0.6   # 60% use an alternative and pay $20 to switch
  abs learn 30 100 --wtp 30,80 --observed "49:184/200,69:116/200" --cost 10   # what do real results say about demand and the best price?
  abs experiment 30 80 --wtp 30,80 --visitors 2000   # compare a bandit, epsilon-greedy and an A/B test at finding the best price
  abs impact 40 --features "Feature A,Feature B" --wtp 30,80   # rank every feature by the buyers it would add or remove
  abs sweep 20 100 --config market.json           # segments (price-sensitive, standard, premium) from a file`;

module.exports = { USAGE };
