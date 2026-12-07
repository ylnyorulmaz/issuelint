const darkMode = {
  title: 'Add dark mode',
  description: 'Users want dark mode on web and mobile. Follow the design from Figma and ship it in the next sprint.',
  type: 'Feature', domain: 'Software',
};
const activation = 'Always follow the device theme, including when it changes while the app is open.';
const design = 'Use the approved dark palette in the attached Theme Specification, section 3.';
const cases = [
  { ...darkMode, criteria: activation, expected: { behavior: 'ok', references: 'not_ok' } },
  { ...darkMode, references: design, expected: { behavior: 'not_ok', references: 'ok' } },
  {
    ...darkMode,
    expected: { scope: 'not_ok', behavior: 'not_ok', references: 'not_ok' },
  },
  {
    ...darkMode,
    scope: 'Include every screen on both platforms.',
    criteria: 'Always follow the device theme, including when it changes while the app is open.',
    references: 'Use the attached, approved Theme Specification, section 3.',
    expected: { scope: 'ok', behavior: 'ok', references: 'ok' },
  },
  // Paired controls: resolve only one dimension at a time.
  {
    ...darkMode,
    scope: 'Include every screen on web and mobile.',
    expected: { scope: 'ok', behavior: 'not_ok', references: 'not_ok' },
  },
  {
    title: 'Publish the product guide',
    description: 'Publish the approved product guide on the website by Friday. The owner has not chosen whether it should be public or restricted to signed-in users.',
    expected: { scope: 'not_ok', completion: 'not_ok' },
  },
  {
    title: 'Publish the product guide',
    description: 'Publish the approved product guide on the website by Friday. Make it accessible to the public without signing in.',
    expected: { scope: 'ok', completion: 'ok' },
  },
  {
    title: 'Change the button label',
    description: 'On the checkout page replace the button label Pay now with Complete purchase.',
    expected: { scope: 'ok', actionability: 'ok', completion: 'ok', references: 'not_applicable' },
  },
  {
    title: 'Send the customer survey',
    description: 'Send one survey email to active customers. The assignee may choose the send time and email layout.',
    expected: { scope: 'ok', behavior: 'ok' },
  },
  {
    title: 'Send renewal reminders',
    description: 'Email a reminder to subscribers scheduled to renew next month. Both paid and unpaid subscribers appear on the renewal list.',
    expected: { behavior: 'not_ok' },
  },
  {
    title: 'Send renewal reminders',
    description: 'Email a reminder to subscribers scheduled to renew next month. Both paid and unpaid subscribers appear on the renewal list.',
    context: 'Send once, seven days before renewal, and exclude subscribers who have already paid.',
    expected: { behavior: 'ok' },
  },
];

// Each pair changes one material fact. Only explicitly labelled dimensions are scored.
const pairs = [
  ['contradictions', 'Send the newsletter', 'Send it today. Do not send it until tomorrow.', 'Send it tomorrow after the scheduled review.'],
  ['actionability', 'Correct an invoice', 'Correct the wrongly billed invoice. We have 30 candidates and do not know which one.', 'On invoice 123, replace the billed quantity of 30 with the confirmed quantity of 3.'],
  ['granularity', 'Quarterly work', 'Migrate the payments database, hire a receptionist and translate the employee handbook.', 'Translate the employee handbook into French.'],
  ['completion', 'Clean the import', 'Remove enough records to call the import clean. The team has not decided which records count as clean.', 'Remove exact duplicate rows. Finish when no exact duplicates remain.'],
  ['outcome', 'Run customer interviews', 'Run interviews. The sponsor has not decided what question the interviews should answer.', 'Interview churned customers to identify their main reason for cancellation.'],
  ['dependencies', 'Print the brochure', 'Printing requires legal approval. Legal cannot review before the print slot, and no substitute approver is assigned.', 'Legal has approved the final file and the printer has confirmed the print slot.'],
  ['clarity', 'Change the queue order', 'Put priority customers first. Two incompatible priority definitions are used here and neither is specified.', 'Serve paid priority-tier customers first, then all other customers in arrival order.'],
  ['feasibility', 'Export the archive', 'Keep every byte of this incompressible 2 GB archive in one file on a target with a hard 1 GB file limit. Splitting is forbidden.', 'Copy this 2 GB archive to the approved drive with a 4 GB per-file limit.'],
];
for (const [dimension, title, ambiguous, resolved] of pairs) {
  cases.push({ title, description: ambiguous, expected: { [dimension]: 'not_ok' } });
  cases.push({ title, description: resolved, expected: { [dimension]: 'ok' } });
}


// Keep expected labels separate from model inputs. Unlabeled dimensions are not scored.
export const sensitivityCases = cases.map(({ expected, ...fields }, index) => ({
  id: 'sensitivity-' + String(index + 1).padStart(2, '0'),
  task: { type: 'Request', domain: 'Other', criteria: '', context: '', ...fields },
  expected,
}));
export { darkMode };
