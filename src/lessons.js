// The lessons of `abs practice`. Plain data, so tests can run every command they mention and the text cannot drift from the engine.
// Each lesson: what it teaches, ONE real command (fixed seed: your output matches the text), how to read it,
// variations to try, and the mistake it prevents. `tool` is the command line the lesson runs.

const LESSONS = [
  {
    title: 'One price: who would buy?',
    goal: 'See what the simulation does with a single price, and what it needs from you.',
    cmd: ['5', '--wtp', '3,8', '--seed', '1'],
    read: [
      '--wtp 3,8 is YOUR assumption: customers would pay between $3 and $8. Nothing here is measured.',
      'PMF Score is the share of simulated customers who would buy at this price.',
      '"maybe" customers are close to their limit: they sit within their tolerance of the price.',
      '--seed 1 fixes the randomness, so you and anyone you share the command with get the same numbers.'
    ],
    tryIt: [
      { cmd: ['9', '--wtp', '3,8', '--seed', '1'], why: 'a price above the top of the range: almost nobody buys' },
      { cmd: ['3', '--wtp', '3,8', '--seed', '1'], why: 'a price at the bottom of the range: everybody buys' }
    ],
    trap: 'Without --wtp the built-in range is $30-$80. It is not your market. Always set it, or load real answers with --wtp-file.'
  },
  {
    title: 'A price curve: where is the best price?',
    goal: 'Compare many prices at once and find the one that earns the most.',
    cmd: ['sweep', '3', '8', '--step', '1', '--wtp', '3,8', '--cost', '1.5', '--seed', '1', '--runs', '10'],
    read: [
      'Each row is a price. PMF falls as the price rises; revenue and profit rise and then fall.',
      'The arrows mark the best price by revenue and by profit. With a cost per unit (--cost) they differ: profit prefers a higher price.',
      '"Spread" (P10 / P50 / P90) is how much the result moves between 10 simulated groups of customers.',
      'That spread covers only chance. It does not cover being wrong about --wtp (next lessons).'
    ],
    tryIt: [
      { cmd: ['sweep', '3', '8', '--step', '1', '--wtp', '3,8', '--cost', '4', '--seed', '1', '--runs', '10'], why: 'a higher unit cost pushes the best-profit price up' },
      { cmd: ['sweep', '5', '8', '--step', '1', '--wtp', '3,8', '--cost', '1.5', '--seed', '1', '--runs', '10'], why: 'the range starts too high: watch for the warning about the edge' }
    ],
    trap: 'If the best price sits at the edge of the range you tested, widen the range: the real optimum may be outside it.'
  },
  {
    title: 'Your assumption decides the answer',
    goal: 'Find a price that still works if your idea of what customers pay is wrong.',
    cmd: ['sweep', '4', '18', '--step', '2', '--cost', '3', '--seed', '1', '--runs', '5', '--wtp-grid', '6,12;5,15;4,18'],
    read: [
      'Each column is the profit under one assumption about WTP; --wtp-grid takes several ranges separated by ";".',
      'The best price changes with the assumption. That is the main risk, and one range alone hides it.',
      '"Best worst case" is the price whose worst outcome is the least bad. "Least regret" never loses much against the best price of any scenario.',
      'When the two agree, that price is a safe first choice to verify with real customers.'
    ],
    tryIt: [
      { cmd: ['sweep', '4', '18', '--step', '2', '--cost', '3', '--seed', '1', '--runs', '5', '--wtp-grid', '6,12;5,15;4,18;3,8'], why: 'add a pessimistic scenario and see how the safe price moves' }
    ],
    trap: 'Do not pick the price that is best under your favorite assumption. Pick the one that survives the assumptions you cannot rule out.'
  },
  {
    title: 'How sure is the number?',
    goal: 'Read a result as a range, not as a single figure.',
    cmd: ['49', '--wtp', '30,80', '--cost', '20', '--runs', '100', '--seed', '1'],
    read: [
      '--runs 100 repeats the simulation on 100 different groups of customers.',
      'The mean is the typical result; P10 and P90 are a bad and a good group (80% of groups fall between them).',
      'A wide spread means a small sample of customers moves the result a lot.'
    ],
    tryIt: [
      { cmd: ['49', '--wtp', '30,80', '--cost', '20', '--runs', '100', '--agents', '300', '--seed', '1'], why: 'more customers per group: the spread narrows' }
    ],
    trap: 'One run is one draw. Quote the range, not one number, and remember the range does not include a wrong --wtp.'
  },
  {
    title: 'Features: what moves buyers?',
    goal: 'Rank which feature adds or loses the most buyers.',
    cmd: ['impact', '40', '--features', 'Feature A,Feature B', '--wtp', '30,80', '--seed', '1'],
    read: [
      'Each feature is removed (if you offer it) or added (if you do not), one at a time, on the same customers.',
      'The change is in points of PMF with a 95% interval: a gain whose interval is far from zero is not noise.',
      'Effects do not simply add up: changing two features together is a different experiment.',
      '--must-have NAME marks a deal-breaker: a customer who needs it and does not get it never buys, at any price.'
    ],
    tryIt: [
      { cmd: ['49', '--features', 'Feature A,Feature B', '--must-have', 'Feature C', '--wtp', '30,80', '--agents', '1000', '--seed', '1'], why: 'a must-have you do NOT offer is a deal-breaker: whoever needs it walks away (1000 customers, so some need it)' }
    ],
    trap: 'The names are placeholders: the engine does not know your product. Say which features really matter (--must-have, --feature-weights) before trusting a ranking.'
  },
  {
    title: 'Subscriptions: price against churn',
    goal: 'Judge a monthly price by what a customer is worth over time, not by the first payment.',
    cmd: ['29', '--cost', '6', '--churn', '0.05', '--cac', '80', '--market-size', '5000', '--fixed-cost', '20000', '--seed', '1'],
    read: [
      '--churn 0.05 means 5% of customers leave each month.',
      'LTV is what one buyer pays over the horizon (12 months by default), minus cost if you gave --cost.',
      'LTV/CAC compares it with what it costs to win a customer (--cac). Payback is how many months to earn that cost back.',
      'Break-even and net profit use --market-size and --fixed-cost.'
    ],
    tryIt: [
      { cmd: ['29', '--cost', '6', '--churn', '0.10', '--cac', '80', '--market-size', '5000', '--fixed-cost', '20000', '--seed', '1'], why: 'double the churn and watch LTV/CAC fall' }
    ],
    trap: 'A price that looks great on the first month can lose money if customers leave fast. --horizon, --discount and --cac need --churn.'
  },
  {
    title: 'Loans: which rate to charge?',
    goal: 'Find the annual rate that earns the most once riskier applicants accept it.',
    tool: 'abs-credit',
    cmd: ['15', '70', '--step', '5', '--agents', '500', '--runs', '3', '--seed', '1'],
    read: [
      'A higher rate earns more per loan but fewer applicants take it (take-up falls).',
      'The ones who still accept are riskier (average PD rises): this is adverse selection.',
      'Profit per applicant therefore rises, peaks and falls. The best rate is the peak, not the highest rate.',
      'Funding cost, loss given default and the rates applicants would accept are YOUR assumptions: replace the defaults with your portfolio.'
    ],
    tryIt: [
      { cmd: ['15', '70', '--step', '5', '--agents', '500', '--runs', '3', '--seed', '1', '--funding', '12'], why: 'a higher cost of funds moves the best rate up' }
    ],
    trap: 'Units: --lgd is a fraction (0.6), while --funding, --rmax, --pd, --cap and --max-pd are percent.'
  },
  {
    title: 'Check it against reality',
    goal: 'Compare the simulation with what really happened, and learn what that says about your assumption.',
    cmd: ['check', '49', '--buyers', '31', '--total', '200', '--wtp', '30,80', '--seed', '1'],
    read: [
      'You offered the product to 200 people at $49 and 31 bought (15.5%).',
      'The simulation under --wtp 30,80 expected about 62%: a clear mismatch.',
      'The message tells you how much lower real willingness to pay would have to be to reproduce what you saw.',
      'It also lists other causes: the audience, trust, timing, features.'
    ],
    tryIt: [
      { cmd: ['check', '49', '--buyers', '31', '--total', '200', '--wtp', '20,55', '--seed', '1'], why: 'with a lower WTP range the simulation and reality agree' },
      { cmd: ['learn', '30', '100', '--wtp', '30,80', '--observed', '49:31/200', '--cost', '10', '--seed', '1'], why: 'learn what your real results say about demand and the best price' }
    ],
    trap: 'The simulation compares scenarios; it does not predict sales. Always test the price with real customers, then bring the result back here.'
  }
];

module.exports = { LESSONS };
