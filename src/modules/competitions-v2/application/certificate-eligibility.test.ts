import assert from "node:assert/strict";
import test from "node:test";
import { buildV2ProgressiveKnockoutPlan } from "../domain/progressive-knockout-plan";

import {
  evaluateV2CertificateEligibility,
  type V2CertificateCompetitionSnapshot,
  type V2CertificateEntrySnapshot,
  type V2CertificateFixtureSnapshot,
  type V2CertificateRevisionSnapshot,
} from "./certificate-eligibility";

const MATCH_ID = "match-1";
const GROUPING_ID = "grouping-1";
const NOW = new Date("2026-09-05T08:00:00.000Z");

type MatchType = V2CertificateCompetitionSnapshot["match"]["type"];
type EntryStatus = V2CertificateEntrySnapshot["status"];

function entry(
  id: string,
  userIds: readonly string[],
  type: MatchType,
  status: EntryStatus = "ACTIVE",
  options: Readonly<{ currentDraftRoster?: boolean }> = {},
): V2CertificateEntrySnapshot {
  const hasCurrentRoster =
    status === "ACTIVE" || (status === "DRAFT" && options.currentDraftRoster === true);
  return {
    id,
    kind: type === "single" ? "INDIVIDUAL" : type === "double" ? "DOUBLES" : "TEAM",
    status,
    version: 0,
    members: userIds.map((userId, index) => ({
      id: `${id}-member-${index + 1}`,
      matchId: MATCH_ID,
      entryId: id,
      userId,
      role: type === "team" && index === 0 ? "captain" : "player",
      status: hasCurrentRoster ? "ACTIVE" : "DISQUALIFIED",
      slot: index + 1,
      rosterVersion: 1,
      effectiveUntil: hasCurrentRoster ? null : NOW,
    })),
  };
}

function resultEvents(
  revisionId: string,
  userIds: readonly string[],
  state: "APPLIED" | "REVERSED",
) {
  const application = {
    id: `${revisionId}-apply`,
    kind: "RESULT_APPLY" as const,
    status: state,
    resultRevisionId: revisionId,
    matchEntryId: null,
    reversesEventId: null,
    failureReason: null,
    appliedAt: NOW,
    effects: userIds.map((userId) => ({ userId })),
  };
  return state === "APPLIED"
    ? [application]
    : [
        application,
        {
          id: `${revisionId}-reversal`,
          kind: "RESULT_REVERSAL" as const,
          status: "APPLIED" as const,
          resultRevisionId: revisionId,
          matchEntryId: null,
          reversesEventId: application.id,
          failureReason: null,
          appliedAt: NOW,
          effects: userIds.map((userId) => ({ userId })),
        },
      ];
}

function revision(
  fixtureId: string,
  sideA: V2CertificateEntrySnapshot,
  sideB: V2CertificateEntrySnapshot,
  options: Readonly<{
    id?: string;
    number?: number;
    status?: V2CertificateRevisionSnapshot["status"];
    resolutionKind?: V2CertificateRevisionSnapshot["resolutionKind"];
    supersedesRevisionId?: string | null;
    settlement?: "APPLIED" | "REVERSED" | "NONE";
  }> = {},
): V2CertificateRevisionSnapshot {
  const status = options.status ?? "CONFIRMED";
  const resolutionKind = options.resolutionKind ?? "PLAYED";
  const id = options.id ?? `${fixtureId}-revision-${options.number ?? 1}`;
  const userIds = [...sideA.members, ...sideB.members].map((member) => member.userId);
  const defaultSettlement =
    resolutionKind === "FORFEIT"
      ? "NONE"
      : status === "CONFIRMED"
        ? "APPLIED"
        : status === "SUPERSEDED"
          ? "REVERSED"
          : "NONE";
  const settlement = options.settlement ?? defaultSettlement;
  return {
    id,
    matchId: MATCH_ID,
    fixtureId,
    revisionNumber: options.number ?? 1,
    status,
    resolutionKind,
    winnerEntryId: sideA.id,
    loserEntryId: sideB.id,
    score:
      resolutionKind === "FORFEIT"
        ? { winnerScore: 1, loserScore: 0 }
        : sideA.kind === "TEAM"
          ? { winnerScore: 3, loserScore: 1 }
          : { bestOf: 3, winnerScore: 2, loserScore: 0 },
    reason: resolutionKind === "FORFEIT" ? "对手弃权" : null,
    verifiedById: status === "PENDING" ? null : "verifier-1",
    supersedesRevisionId: options.supersedesRevisionId ?? null,
    resolvedAt: status === "PENDING" ? null : NOW,
    settlementEvents:
      settlement === "NONE" ? [] : resultEvents(id, userIds, settlement),
  };
}

function fixture(
  sideA: V2CertificateEntrySnapshot,
  sideB: V2CertificateEntrySnapshot,
  positions: readonly [number, number],
  options: Readonly<{
    id?: string;
    stage?: "GROUP" | "KNOCKOUT";
    status?: V2CertificateFixtureSnapshot["status"];
    revisions?: readonly V2CertificateRevisionSnapshot[];
    resolutionKind?: "PLAYED" | "FORFEIT";
    groupPosition?: number;
    roundNumber?: number;
    position?: number;
  }> = {},
): V2CertificateFixtureSnapshot {
  const stage = options.stage ?? "GROUP";
  const groupPosition = options.groupPosition ?? 1;
  const groupKey = `group:${String(groupPosition).padStart(4, "0")}`;
  const id = options.id ?? `${stage.toLowerCase()}-${sideA.id}-${sideB.id}`;
  const status = options.status ?? "COMPLETED";
  return {
    id,
    matchId: MATCH_ID,
    fixtureKey:
      stage === "GROUP"
        ? `${groupKey}:pair:${String(positions[0]).padStart(4, "0")}-${String(
            positions[1],
          ).padStart(4, "0")}`
        : `knockout:r${String(options.roundNumber ?? 1).padStart(4, "0")}:m${String(
            options.position ?? 1,
          ).padStart(4, "0")}`,
    stage,
    status,
    groupId: stage === "GROUP" ? `group-${groupPosition}` : null,
    groupKey: stage === "GROUP" ? groupKey : null,
    roundNumber: stage === "KNOCKOUT" ? options.roundNumber ?? 1 : null,
    position: stage === "KNOCKOUT" ? options.position ?? 1 : null,
    sideAEntryId: sideA.id,
    sideBEntryId: sideB.id,
    sideARosterVersion: 1,
    sideBRosterVersion: 1,
    completedAt: status === "COMPLETED" ? NOW : null,
    lineupMembers: [
      ...sideA.members.map((member) => ({
        id: `${id}-lineup-a-${member.slot}`,
        matchId: MATCH_ID,
        fixtureId: id,
        entryId: sideA.id,
        entryMemberId: member.id,
        side: "SIDE_A" as const,
        position: member.slot,
      })),
      ...sideB.members.map((member) => ({
        id: `${id}-lineup-b-${member.slot}`,
        matchId: MATCH_ID,
        fixtureId: id,
        entryId: sideB.id,
        entryMemberId: member.id,
        side: "SIDE_B" as const,
        position: member.slot,
      })),
    ],
    resultRevisions:
      options.revisions ??
      (status === "COMPLETED"
        ? [revision(id, sideA, sideB, { resolutionKind: options.resolutionKind })]
        : []),
  };
}

function snapshot(
  type: MatchType,
  format: V2CertificateCompetitionSnapshot["match"]["format"],
  groups: readonly (readonly V2CertificateEntrySnapshot[])[],
  fixtures: readonly V2CertificateFixtureSnapshot[],
  extraEntries: readonly V2CertificateEntrySnapshot[] = [],
): V2CertificateCompetitionSnapshot {
  const groupedEntries = groups.flat();
  const entries = [...groupedEntries, ...extraEntries];
  const knockoutFixtures = fixtures.filter((item) => item.stage === "KNOCKOUT");
  const hasKnockout = knockoutFixtures.length > 0;
  return {
    match: {
      id: MATCH_ID,
      engineVersion: "V2",
      status: "ongoing",
      isQuickMatch: false,
      type,
      format,
      groupingGeneratedAt: NOW,
      teamMinMembers: type === "team" ? 2 : null,
      teamMaxMembers: type === "team" ? 4 : null,
    },
    grouping: {
      id: GROUPING_ID,
      matchId: MATCH_ID,
      v2SchemaVersion: 1,
      seedMethod: "MIN_DIFF",
      standingsPolicyVersion: 1,
      qualifiersPerGroup: format === "group_then_knockout" ? 1 : null,
      bracketPolicyVersion: format === "group_then_knockout" ? 1 : null,
      createdAt: NOW,
      qualificationSnapshot: hasKnockout
        ? { id: "qualification-1", matchId: MATCH_ID, groupingId: GROUPING_ID }
        : null,
    },
    groups: groups.map((members, groupIndex) => ({
      id: `group-${groupIndex + 1}`,
      matchId: MATCH_ID,
      groupingId: GROUPING_ID,
      groupKey: `group:${String(groupIndex + 1).padStart(4, "0")}`,
      position: groupIndex + 1,
      entries: members.map((member, entryIndex) => ({
        id: `membership-${member.id}`,
        matchId: MATCH_ID,
        groupId: `group-${groupIndex + 1}`,
        entryId: member.id,
        position: entryIndex + 1,
        globalSeedRank:
          groups.slice(0, groupIndex).reduce((total, group) => total + group.length, 0) +
          entryIndex +
          1,
        entryVersion: 0,
        rosterVersion: 1,
      })),
    })),
    entries,
    fixtures,
    fixtureDependencies: hasKnockout
      ? knockoutFixtures.flatMap((item, index) => [
          {
            id: `${item.id}-dependency-a`,
            matchId: MATCH_ID,
            sourceFixtureId: null,
            sourceOutcome: null,
            sourceQualificationStandingId: `standing-${index}-a`,
            targetFixtureId: item.id,
            targetSide: "SIDE_A" as const,
          },
          {
            id: `${item.id}-dependency-b`,
            matchId: MATCH_ID,
            sourceFixtureId: null,
            sourceOutcome: null,
            sourceQualificationStandingId: `standing-${index}-b`,
            targetFixtureId: item.id,
            targetSide: "SIDE_B" as const,
          },
        ])
      : [],
  };
}

function progressiveSnapshot(options: {
  frozenGroups?: number;
  completed?: boolean;
  emptySecondGroup?: boolean;
  otherGroupInProgress?: boolean;
} = {}): V2CertificateCompetitionSnapshot {
  const frozenGroups = options.frozenGroups ?? 0;
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single", options.emptySecondGroup ? "DISQUALIFIED" : "ACTIVE");
  const d = entry("entry-d", ["user-d"], "single", options.emptySecondGroup ? "DISQUALIFIED" : "ACTIVE");
  const base = snapshot("single", "group_then_knockout", [[a, b], [c, d]], [
    fixture(a, b, [1, 2]), fixture(c, d, [1, 2], {
      groupPosition: 2, status: options.otherGroupInProgress ? "READY" : "COMPLETED",
    }),
  ]);
  const plan = buildV2ProgressiveKnockoutPlan({ groupingId: GROUPING_ID, groups: base.groups, qualifiersPerGroup: 1 });
  const groups = base.groups.map((group, index) => ({
    ...group,
    qualificationSnapshot: index >= frozenGroups ? null : {
      id: `group-qualification-${index + 1}`, matchId: MATCH_ID, groupId: group.id,
      schemaVersion: 1, standingsPolicyVersion: 1, sourceRevisionFingerprint: "a".repeat(64),
      standings: group.entries.map((membership, rankIndex) => {
        const inactive = options.emptySecondGroup === true && index === 1;
        return {
          id: `standing-${membership.entryId}`, matchId: MATCH_ID,
          snapshotId: `group-qualification-${index + 1}`, groupId: group.id,
          entryId: membership.entryId, rank: rankIndex + 1, qualified: rankIndex === 0 && !inactive,
          qualificationOrder: rankIndex === 0 && !inactive ? index + 1 : null,
          entryVersion: 0, rosterVersion: 1,
          played: inactive ? 0 : 1, wins: inactive ? 0 : Number(rankIndex === 0),
          losses: inactive ? 0 : Number(rankIndex !== 0),
          scoreFor: inactive ? 0 : rankIndex === 0 ? 2 : 0,
          scoreAgainst: inactive ? 0 : rankIndex === 0 ? 0 : 2,
          scoreDifferential: inactive ? 0 : rankIndex === 0 ? 2 : -2,
          ineligibilityReason: inactive ? "DISQUALIFIED" : null,
        };
      }),
    },
  }));
  const final = fixture(a, c, [1, 1], { id: "progressive-final", stage: "KNOCKOUT" });
  const hasA = frozenGroups >= 1;
  const hasB = frozenGroups >= 2 && !options.emptySecondGroup;
  const bye = frozenGroups >= 2 && options.emptySecondGroup;
  const knockout: V2CertificateFixtureSnapshot = {
    ...final,
    status: bye ? "VOIDED" : options.completed ? "COMPLETED" : hasA && hasB ? "READY" : "SCHEDULED",
    sideAEntryId: hasA ? a.id : null, sideBEntryId: hasB ? c.id : null,
    sideARosterVersion: hasA ? 1 : null, sideBRosterVersion: hasB ? 1 : null,
    lineupMembers: final.lineupMembers.filter((lineup) => lineup.side === "SIDE_A" ? hasA : hasB),
    resultRevisions: options.completed ? final.resultRevisions : [],
    completedAt: options.completed || bye ? NOW : null,
    startedAt: null, version: 0,
    metadata: {
      publication: "V2_PROGRESSIVE_KNOCKOUT_BRACKET", schemaVersion: 1, bracketPolicyVersion: 2,
      groupingId: GROUPING_ID, layoutFingerprint: plan.layoutFingerprint,
      publishedAt: NOW.toISOString(), roundNumber: 1, position: 1,
    },
    administrativeResolution: bye ? {
      id: "admin-bye", matchId: MATCH_ID, fixtureId: final.id, kind: "ADMIN_BYE",
      advancingEntryId: a.id, advancingRosterVersion: 1, resolvedById: "manager", reason: "已确认的来源席位无晋级者", createdAt: NOW,
    } : null,
  };
  return {
    ...base,
    match: { ...base.match, status: options.completed || bye ? "finished" : "ongoing" },
    grouping: { ...base.grouping!, knockoutSchedule: {
      id: "progressive-schedule", matchId: MATCH_ID, groupingId: GROUPING_ID,
      schemaVersion: 1, bracketPolicyVersion: 2, layoutFingerprint: plan.layoutFingerprint, createdAt: NOW,
    } },
    groups,
    fixtures: [...base.fixtures, knockout],
    fixtureDependencies: base.groups.map((group, index) => ({
      id: `progressive-source-${index}`, matchId: MATCH_ID,
      sourceFixtureId: null, sourceOutcome: null, sourceQualificationStandingId: null,
      sourceGroupId: group.id, sourceGroupRank: 1,
      targetFixtureId: final.id, targetSide: index === 0 ? "SIDE_A" : "SIDE_B",
    })),
  };
}

test("progressive certificates retain real participation eligibility before, during and after qualification", () => {
  for (const source of [progressiveSnapshot(), progressiveSnapshot({ frozenGroups: 1, otherGroupInProgress: true }),
    progressiveSnapshot({ frozenGroups: 2 }), progressiveSnapshot({ frozenGroups: 2, completed: true })]) {
    assert.equal(source.grouping?.qualificationSnapshot, null);
    const result = evaluateV2CertificateEligibility(source, "user-a");
    assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
    if (result.state === "ELIGIBLE") {
      assert.equal(result.qualifyingRevisionIds.length, source.match.status === "finished" ? 2 : 1);
    }
  }
});

test("progressive certificates reject incomplete authority, cross-group sources and polluted standings", () => {
  const valid = progressiveSnapshot({ frozenGroups: 2 });
  const frozenGroup = valid.groups[0].qualificationSnapshot!;
  const corrupted: V2CertificateCompetitionSnapshot[] = [
    { ...valid, fixtureDependencies: valid.fixtureDependencies.slice(1) },
    { ...valid, fixtures: valid.fixtures.filter((item) => item.stage !== "KNOCKOUT") },
    { ...valid, fixtureDependencies: valid.fixtureDependencies.map((dependency, index) => index === 0
      ? { ...dependency, sourceGroupId: "group-2" } : dependency) },
    { ...valid, groups: valid.groups.map((group, index) => index === 0 ? { ...group,
      qualificationSnapshot: { ...frozenGroup, standings: frozenGroup.standings.map((standing, standingIndex) => standingIndex === 0
        ? { ...standing, entryId: "entry-c" } : standing) },
    } : group) },
    { ...valid, grouping: { ...valid.grouping!, qualificationSnapshot: { id: "forged-global", matchId: MATCH_ID, groupingId: GROUPING_ID } } },
    { ...valid, grouping: { ...valid.grouping!, knockoutSchedule: null } },
    { ...valid, match: { ...valid.match, status: "finished" } },
    { ...valid, fixtures: valid.fixtures.map((item) => item.stage === "KNOCKOUT" ? { ...item, metadata: null } : item) },
    { ...valid, groups: valid.groups.map((group, index) => index === 1 ? { ...group, qualificationSnapshot: null } : group) },
  ];
  for (const source of corrupted) {
    assert.equal(evaluateV2CertificateEligibility(source, "user-a").state, "INTEGRITY_ERROR");
  }
});

test("a verified progressive bye preserves certificates but contributes no play evidence", () => {
  const source = progressiveSnapshot({ frozenGroups: 2, emptySecondGroup: true });
  const result = evaluateV2CertificateEligibility(source, "user-a");
  assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
  if (result.state === "ELIGIBLE") assert.equal(result.qualifyingRevisionIds.length, 1);
  const unknownSource = { ...source, groups: source.groups.map((group, index) => index === 1
    ? { ...group, qualificationSnapshot: null } : group) };
  assert.equal(evaluateV2CertificateEligibility(unknownSource, "user-a").state, "INTEGRITY_ERROR");
  const a = source.entries.find((item) => item.id === "entry-a")!;
  const b = source.entries.find((item) => item.id === "entry-b")!;
  const noPlayed = { ...source, fixtures: source.fixtures.map((item) => item.id === "group-entry-a-entry-b"
    ? fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" }) : item) };
  const noEvidence = evaluateV2CertificateEligibility(noPlayed, "user-a");
  assert.equal(noEvidence.state, "INELIGIBLE", JSON.stringify(noEvidence));
  if (noEvidence.state === "INELIGIBLE") assert.equal(noEvidence.code, "NO_CONFIRMED_FIXTURE");
});

for (const type of ["single", "double", "team"] as const) {
  for (const format of ["group_only", "group_then_knockout"] as const) {
    test(`${type} + ${format} qualifies from the current EntryMember roster`, () => {
      const rosterSize = type === "single" ? 1 : 2;
      const a = entry(
        "entry-a",
        Array.from({ length: rosterSize }, (_, index) => `user-a-${index + 1}`),
        type,
      );
      const b = entry(
        "entry-b",
        Array.from({ length: rosterSize }, (_, index) => `user-b-${index + 1}`),
        type,
      );
      const result = evaluateV2CertificateEligibility(
        snapshot(type, format, [[a, b]], [fixture(a, b, [1, 2])]),
        "user-a-1",
      );
      assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
    });
  }
}

test("a forfeit satisfies an active-opponent obligation but is not participation evidence", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  const played = fixture(a, b, [1, 2]);
  const forfeit = fixture(a, c, [1, 3], { resolutionKind: "FORFEIT" });
  const other = fixture(b, c, [2, 3]);
  const eligible = evaluateV2CertificateEligibility(
    snapshot("single", "group_only", [[a, b, c]], [played, forfeit, other]),
    "user-a",
  );
  assert.equal(eligible.state, "ELIGIBLE");

  const onlyForfeit = evaluateV2CertificateEligibility(
    snapshot("single", "group_only", [[a, b]], [
      fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" }),
    ]),
    "user-a",
  );
  assert.equal(onlyForfeit.state, "INELIGIBLE");
  if (onlyForfeit.state === "INELIGIBLE") {
    assert.equal(onlyForfeit.code, "NO_CONFIRMED_FIXTURE");
  }
});

test("FORFEIT with any global settlement is corrupt", () => {
  const a = entry("entry-a", ["user-a", "user-a2"], "double");
  const b = entry("entry-b", ["user-b", "user-b2"], "double");
  const base = fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" });
  const current = base.resultRevisions[0];
  const corrupted = {
    ...base,
    resultRevisions: [{
      ...current,
      settlementEvents: resultEvents(current.id, ["user-a", "user-a2", "user-b", "user-b2"], "APPLIED"),
    }],
  };
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("double", "group_only", [[a, b]], [corrupted]),
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );
});

test("a pending correction in an applicant's knockout lineup blocks issuance", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const group = fixture(a, b, [1, 2]);
  const knockoutId = "knockout-final";
  const pending = revision(knockoutId, a, b, {
    id: "knockout-pending",
    status: "PENDING",
    settlement: "NONE",
  });
  const knockout = fixture(a, b, [1, 2], {
    id: knockoutId,
    stage: "KNOCKOUT",
    status: "READY",
    revisions: [pending],
  });
  const result = evaluateV2CertificateEligibility(
    snapshot("single", "group_then_knockout", [[a, b]], [group, knockout]),
    "user-a",
  );
  assert.equal(result.state, "INELIGIBLE");
  if (result.state === "INELIGIBLE") assert.equal(result.code, "PENDING_RESULT");
});

test("a played knockout result can prove participation while forfeits settle group duties", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const groupForfeit = fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" });
  const knockout = fixture(a, b, [1, 2], {
    id: "knockout-final",
    stage: "KNOCKOUT",
  });
  const result = evaluateV2CertificateEligibility(
    snapshot(
      "single",
      "group_then_knockout",
      [[a, b]],
      [groupForfeit, knockout],
    ),
    "user-a",
  );
  assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
});

test("an inactive opponent's voided pair is no obligation, including retained completedAt", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single", "DISQUALIFIED");
  const c = entry("entry-c", ["user-c"], "single");
  const voidedBase = fixture(a, b, [1, 2], { status: "VOIDED", revisions: [] });
  const old = revision(voidedBase.id, a, b, {
    status: "VOIDED",
    settlement: "REVERSED",
  });
  const result = evaluateV2CertificateEligibility(
    snapshot(
      "single",
      "group_only",
      [[a, b, c]],
      [
        { ...voidedBase, completedAt: NOW, resultRevisions: [old] },
        fixture(a, c, [1, 3]),
        fixture(b, c, [2, 3], { status: "VOIDED", revisions: [] }),
      ],
    ),
    "user-a",
  );
  assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
});

test("a group-only fixture can have an earlier reversed result and a new confirmed result", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  const d = entry("entry-d", ["user-d"], "single");
  const original = fixture(a, b, [1, 2]);
  const rejected = revision(original.id, a, b, { status: "REJECTED" });
  const voided = revision(original.id, a, b, {
    number: 2,
    status: "VOIDED",
    settlement: "REVERSED",
  });
  const recorded = revision(original.id, b, a, { number: 3 });
  const otherGroup = fixture(c, d, [1, 2], { groupPosition: 2 });
  const state = snapshot("single", "group_only", [[a, b], [c, d]], [
    { ...original, resultRevisions: [rejected, voided, recorded] },
    otherGroup,
  ]);

  const recordedEligibility = evaluateV2CertificateEligibility(state, "user-a");
  assert.equal(recordedEligibility.state, "ELIGIBLE");
  assert.deepEqual(recordedEligibility.qualifyingRevisionIds, [recorded.id]);
  assert.equal(evaluateV2CertificateEligibility(state, "user-c").state, "ELIGIBLE");

  const superseded = revision(original.id, b, a, { number: 3, status: "SUPERSEDED" });
  const corrected = revision(original.id, b, a, {
    number: 4,
    supersedesRevisionId: recorded.id,
  });
  const afterCorrection = {
    ...state,
    fixtures: [
      { ...original, resultRevisions: [rejected, voided, superseded, corrected] },
      otherGroup,
    ],
  };
  const correctedEligibility = evaluateV2CertificateEligibility(afterCorrection, "user-a");
  assert.equal(correctedEligibility.state, "ELIGIBLE");
  assert.deepEqual(correctedEligibility.qualifyingRevisionIds, [corrected.id]);

  const afterSecondVoid = {
    ...state,
    fixtures: [
      {
        ...original,
        status: "VOIDED" as const,
        resultRevisions: [rejected, voided, superseded, revision(original.id, b, a, {
          number: 4,
          status: "VOIDED",
          supersedesRevisionId: recorded.id,
          settlement: "REVERSED",
        })],
      },
      otherGroup,
    ],
  };
  const voidedEligibility = evaluateV2CertificateEligibility(afterSecondVoid, "user-a");
  assert.equal(voidedEligibility.state, "INELIGIBLE");
  assert.equal(voidedEligibility.code, "NO_CONFIRMED_FIXTURE");
  assert.equal(evaluateV2CertificateEligibility(afterSecondVoid, "user-c").state, "ELIGIBLE");
});

test("a detached effective result must be a fully reversed played result before the new root", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const base = fixture(a, b, [1, 2]);
  const voided = revision(base.id, a, b, { status: "VOIDED", settlement: "REVERSED" });
  const recorded = revision(base.id, b, a, { number: 2 });
  const invalidHistories = [
    [{ ...voided, settlementEvents: voided.settlementEvents.slice(0, 1) }, recorded],
    [{ ...voided, resolvedAt: new Date(NOW.getTime() + 1) }, recorded],
    [revision(base.id, a, b, { status: "VOIDED", resolutionKind: "FORFEIT" }), recorded],
    [revision(base.id, b, a), revision(base.id, a, b, {
      number: 2, status: "VOIDED", settlement: "REVERSED",
    })],
  ];
  for (const revisions of invalidHistories) {
    const state = snapshot("single", "group_only", [[a, b]], [
      { ...base, resultRevisions: revisions },
    ]);
    assert.equal(evaluateV2CertificateEligibility(state, "user-a").state, "INTEGRITY_ERROR");
  }

  const knockoutFormat = snapshot("single", "group_then_knockout", [[a, b]], [
    { ...base, resultRevisions: [voided, recorded] },
  ]);
  assert.equal(evaluateV2CertificateEligibility(knockoutFormat, "user-a").state, "INTEGRITY_ERROR");
});

test("VOIDED, READY, and SCHEDULED pairs against active opponents remain incomplete before closure", () => {
  for (const status of ["VOIDED", "READY", "SCHEDULED"] as const) {
    const a = entry("entry-a", ["user-a"], "single");
    const b = entry("entry-b", ["user-b"], "single");
    const c = entry("entry-c", ["user-c"], "single");
    const result = evaluateV2CertificateEligibility(
      snapshot(
        "single",
        "group_only",
        [[a, b, c]],
        [
          fixture(a, b, [1, 2], { status, revisions: [] }),
          fixture(a, c, [1, 3]),
          fixture(b, c, [2, 3]),
        ],
      ),
      "user-a",
    );
    assert.equal(result.state, "INELIGIBLE", `${status}: ${JSON.stringify(result)}`);
    if (result.state === "INELIGIBLE") {
      assert.equal(result.code, "INCOMPLETE_ACTIVE_OPPONENT_FIXTURES");
    }
  }
});

for (const type of ["single", "double", "team"] as const) {
  for (const format of ["group_only", "group_then_knockout"] as const) {
    test(`${type} + ${format} excludes voided group pairs only after the competition finishes`, () => {
      const rosterSize = type === "single" ? 1 : 2;
      const a = entry("entry-a", Array.from({ length: rosterSize }, (_, i) => `user-a${i}`), type);
      const b = entry("entry-b", Array.from({ length: rosterSize }, (_, i) => `user-b${i}`), type);
      const c = entry("entry-c", Array.from({ length: rosterSize }, (_, i) => `user-c${i}`), type);
      const state = snapshot(type, format, [[a, b, c]], [
        fixture(a, b, [1, 2]),
        fixture(a, c, [1, 3], { status: "VOIDED" }),
        fixture(b, c, [2, 3], { status: "VOIDED" }),
      ]);
      for (const status of ["registration", "ongoing"] as const) {
        const result = evaluateV2CertificateEligibility({ ...state, match: { ...state.match, status } }, "user-a0");
        assert.equal(result.state, "INELIGIBLE");
        if (result.state === "INELIGIBLE") assert.equal(result.code, "INCOMPLETE_ACTIVE_OPPONENT_FIXTURES");
      }
      const finished = { ...state, match: { ...state.match, status: "finished" as const } };
      for (const userId of [...a.members, ...b.members].map(member => member.userId)) {
        const result = evaluateV2CertificateEligibility(finished, userId);
        assert.equal(result.state, "ELIGIBLE", JSON.stringify(result));
        if (result.state === "ELIGIBLE") assert.deepEqual(result.qualifyingRevisionIds, [state.fixtures[0].resultRevisions[0].id]);
      }
      const noPlayed = evaluateV2CertificateEligibility(finished, "user-c0");
      assert.equal(noPlayed.state, "INELIGIBLE");
      if (noPlayed.state === "INELIGIBLE") assert.equal(noPlayed.code, "NO_CONFIRMED_FIXTURE");
    });
  }
}

test("finishing does not waive READY or SCHEDULED obligations, even alongside a voided pair", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  for (const status of ["READY", "SCHEDULED"] as const) {
    const state = snapshot("single", "group_only", [[a, b, c]], [
      fixture(a, b, [1, 2], { status }),
      fixture(a, c, [1, 3]),
      fixture(b, c, [2, 3], { status: "VOIDED" }),
    ]);
    const result = evaluateV2CertificateEligibility({ ...state, match: { ...state.match, status: "finished" } }, "user-a");
    assert.equal(result.state, "INELIGIBLE");
    if (result.state === "INELIGIBLE") assert.equal(result.code, "INCOMPLETE_ACTIVE_OPPONENT_FIXTURES");
  }
});

test("closed competitions with voided pairs still reject pending results and pending corrections", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  for (const correction of [false, true]) {
    const played = fixture(a, b, [1, 2]);
    const pending = revision(played.id, a, b, {
      number: correction ? 2 : 1,
      status: "PENDING",
      supersedesRevisionId: correction ? played.resultRevisions[0].id : null,
    });
    const state = snapshot("single", "group_only", [[a, b, c]], [
      { ...played, status: correction ? "COMPLETED" : "READY", completedAt: correction ? NOW : null,
        resultRevisions: correction ? [...played.resultRevisions, pending] : [pending] },
      fixture(a, c, [1, 3], { status: "VOIDED" }),
      fixture(b, c, [2, 3], { status: "VOIDED" }),
    ]);
    const result = evaluateV2CertificateEligibility({ ...state, match: { ...state.match, status: "finished" } }, "user-a");
    assert.equal(result.state, "INELIGIBLE");
    if (result.state === "INELIGIBLE") assert.equal(result.code, "PENDING_RESULT");
  }
});

test("a closed competition with only forfeits and voids provides no participation evidence", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  const state = snapshot("single", "group_only", [[a, b, c]], [
    fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" }),
    fixture(a, c, [1, 3], { status: "VOIDED" }),
    fixture(b, c, [2, 3], { status: "VOIDED" }),
  ]);
  const result = evaluateV2CertificateEligibility({ ...state, match: { ...state.match, status: "finished" } }, "user-a");
  assert.equal(result.state, "INELIGIBLE");
  if (result.state === "INELIGIBLE") assert.equal(result.code, "NO_CONFIRMED_FIXTURE");
});

test("closed voided fixtures still require a valid revision and settlement history", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  const voided = fixture(a, b, [1, 2], { status: "VOIDED" });
  const old = revision(voided.id, a, b, { status: "VOIDED", settlement: "REVERSED" });
  const state = snapshot("single", "group_only", [[a, b, c]], [
    { ...voided, completedAt: NOW, resultRevisions: [old] },
    fixture(a, c, [1, 3]),
    fixture(b, c, [2, 3]),
  ]);
  const finished = { ...state, match: { ...state.match, status: "finished" as const } };
  assert.equal(evaluateV2CertificateEligibility(finished, "user-a").state, "ELIGIBLE");
  const corrupt = { ...finished, fixtures: finished.fixtures.map(f => f.id === voided.id
    ? { ...f, resultRevisions: [{ ...old, settlementEvents: resultEvents(old.id, ["user-a", "user-b"], "APPLIED") }] }
    : f) };
  assert.equal(evaluateV2CertificateEligibility(corrupt, "user-a").state, "INTEGRITY_ERROR");
});

test("legal DRAFT rosters do not corrupt history and cannot own a certificate", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const draft = entry(
    "entry-draft",
    ["user-draft"],
    "single",
    "DRAFT",
    { currentDraftRoster: true },
  );
  const state = snapshot("single", "group_only", [[a, b]], [fixture(a, b, [1, 2])], [draft]);
  assert.equal(evaluateV2CertificateEligibility(state, "user-a").state, "ELIGIBLE");
  const draftResult = evaluateV2CertificateEligibility(state, "user-draft");
  assert.equal(draftResult.state, "INELIGIBLE");
  if (draftResult.state === "INELIGIBLE") {
    assert.equal(draftResult.code, "NOT_ACTIVE_ENTRY");
  }
});

test("DOUBLE and TEAM roster cardinality/captain drift fails closed", () => {
  const incompleteDouble = entry("entry-a", ["user-a"], "double");
  const normalDouble = entry("entry-b", ["user-b", "user-b2"], "double");
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("double", "group_only", [[incompleteDouble, normalDouble]], [
        fixture(incompleteDouble, normalDouble, [1, 2]),
      ]),
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );

  const teamA = entry("entry-ta", ["captain-a", "player-a"], "team");
  const teamB = entry("entry-tb", ["captain-b", "player-b"], "team");
  const noCaptain = {
    ...teamA,
    members: teamA.members.map((member) => ({ ...member, role: "player" as const })),
  };
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("team", "group_only", [[noCaptain, teamB]], [
        fixture(noCaptain, teamB, [1, 2]),
      ]),
      "captain-a",
    ).state,
    "INTEGRITY_ERROR",
  );
});

test("settlement effects must cover every member of both frozen rosters exactly once", () => {
  const a = entry("entry-a", ["user-a", "user-a2"], "double");
  const b = entry("entry-b", ["user-b", "user-b2"], "double");
  const valid = fixture(a, b, [1, 2]);
  const current = valid.resultRevisions[0];
  const bad = {
    ...valid,
    resultRevisions: [{
      ...current,
      settlementEvents: [{
        ...current.settlementEvents[0],
        effects: [{ userId: "user-a" }, { userId: "user-b" }],
      }],
    }],
  };
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("double", "group_only", [[a, b]], [bad]),
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );
});

test("the accepted correction chain may coexist with rejected side branches", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const base = fixture(a, b, [1, 2]);
  const old = revision(base.id, a, b, {
    id: "revision-old",
    number: 1,
    status: "SUPERSEDED",
    settlement: "REVERSED",
  });
  const rejected = revision(base.id, a, b, {
    id: "revision-rejected",
    number: 2,
    status: "REJECTED",
    supersedesRevisionId: old.id,
    settlement: "NONE",
  });
  const current = revision(base.id, a, b, {
    id: "revision-current",
    number: 3,
    supersedesRevisionId: old.id,
  });
  const state = snapshot("single", "group_only", [[a, b]], [{
    ...base,
    resultRevisions: [old, rejected, current],
  }]);
  assert.equal(evaluateV2CertificateEligibility(state, "user-a").state, "ELIGIBLE");

  const broken = snapshot("single", "group_only", [[a, b]], [{
    ...base,
    resultRevisions: [
      { ...old, settlementEvents: old.settlementEvents.slice(0, 1) },
      rejected,
      current,
    ],
  }]);
  assert.equal(
    evaluateV2CertificateEligibility(broken, "user-a").state,
    "INTEGRITY_ERROR",
  );
});

test("a forfeit correction chain remains valid but still provides no played evidence", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const base = fixture(a, b, [1, 2], { resolutionKind: "FORFEIT" });
  const old = revision(base.id, a, b, {
    id: "forfeit-old",
    status: "SUPERSEDED",
    resolutionKind: "FORFEIT",
  });
  const current = revision(base.id, a, b, {
    id: "forfeit-current",
    number: 2,
    resolutionKind: "FORFEIT",
    supersedesRevisionId: old.id,
  });
  const result = evaluateV2CertificateEligibility(
    snapshot("single", "group_only", [[a, b]], [{
      ...base,
      resultRevisions: [
        old,
        {
          ...current,
          winnerEntryId: b.id,
          loserEntryId: a.id,
        },
      ],
    }]),
    "user-a",
  );
  assert.equal(result.state, "INELIGIBLE", JSON.stringify(result));
  if (result.state === "INELIGIBLE") {
    assert.equal(result.code, "NO_CONFIRMED_FIXTURE");
  }
});

test("missing pairs, corrupt lineups, and partial knockout publication fail closed", () => {
  const a = entry("entry-a", ["user-a"], "single");
  const b = entry("entry-b", ["user-b"], "single");
  const c = entry("entry-c", ["user-c"], "single");
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("single", "group_only", [[a, b, c]], [
        fixture(a, b, [1, 2]),
        fixture(a, c, [1, 3]),
      ]),
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );

  const valid = fixture(a, b, [1, 2]);
  assert.equal(
    evaluateV2CertificateEligibility(
      snapshot("single", "group_only", [[a, b]], [{
        ...valid,
        lineupMembers: valid.lineupMembers.slice(1),
      }]),
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );

  const knockout = fixture(a, b, [1, 2], {
    id: "knockout-final",
    stage: "KNOCKOUT",
  });
  const partial = snapshot(
    "single",
    "group_then_knockout",
    [[a, b]],
    [valid, knockout],
  );
  assert.equal(
    evaluateV2CertificateEligibility(
      { ...partial, fixtureDependencies: [] },
      "user-a",
    ).state,
    "INTEGRITY_ERROR",
  );
});
