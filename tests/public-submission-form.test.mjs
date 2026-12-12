import test from "node:test";
import assert from "node:assert/strict";
import { appLoader } from "./helpers/load-app.mjs";
import { find, getHelpFormHarness, memoryStorage, tick } from "./helpers/get-help-form.mjs";

// Run the actual component callbacks with real RHF reset/register behavior.
// React scheduling and browser storage are controlled; this is NOT a DOM/browser test.
const helper = appLoader()("src/features/assistance/lib/publicSubmissionAttempt.ts");
const requestId = "bc9db68e-6eae-4aca-a22e-3571ae10e8b4";
const submissionId = "7b828e94-bc49-435b-a1dc-f2d4d01f6fe0";
const animal = { species: "dog", sex: "male", alteredStatus: "unknown", rabiesStatus: "unknown", preventionUseStatus: "unknown",
  medicalConcerns: "PRIVATE MEDICAL", serviceIds: ["50000000-0000-0000-0000-000000000101"], serviceAdviceRequested: false };

for (const storageFailure of [false, true]) {
  test(`restored retry clears actual RHF values/defaults on success (storage failure: ${storageFailure})`, async () => {
    const storage = memoryStorage();
    helper.beginSubmissionAttempt(storage, { firstName: "PRIVATE", lastName: "PRIVATE", phone: "555-0102",
      helpSummary: "PRIVATE MEDICAL", availableDays: ["monday"], statedContributionAmount: 25,
      animals: [animal, { ...animal, species: "cat" }] }, () => submissionId);
    let calls = 0;
    const h = await getHelpFormHarness({ storage, async submit(envelope) {
      calls++;
      assert.equal(envelope.submissionId, submissionId);
      assert.equal(envelope.contractVersion, 3);
      assert.equal(envelope.data.helpSummary, "PRIVATE MEDICAL");
      assert.equal(envelope.data.animals.length, 2);
      if (storageFailure) storage.setItem = () => { throw Error("quota"); };
      return { success: true, requestId, status: "new" };
    } });
    const retry = find(h.render(), (n) => n.type === "button" && n.props.children === "Retry this submission")[0];
    assert.ok(retry);
    assert.equal(h.form.control._formValues.firstName, "PRIVATE");
    assert.equal(h.form.control._formValues.animals.length, 2);
    retry.props.onClick(); retry.props.onClick(); // Same-turn double click must only send once.
    await tick();
    assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(h.form.control._formValues), /PRIVATE|555-0102/);
    assert.doesNotMatch(JSON.stringify(h.form.control._defaultValues), /PRIVATE|555-0102/);
    assert.ok(!h.form.control._formValues.statedContributionAmount);
    assert.equal(find(h.render(), (n) => n.type === "button" && n.props.type === "submit")[0].props.disabled, true);
    assert.doesNotMatch(JSON.stringify([...storage.values]), /PRIVATE|555-0102/);
    if (storageFailure) assert.throws(() => helper.readSubmissionAttempt(storage));
    else assert.equal(helper.readSubmissionAttempt(storage).state, "complete");
  });
}
