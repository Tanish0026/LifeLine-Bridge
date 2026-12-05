import type { Category, PriorityBand } from '../../shared/constants';
import type { Extraction } from '../../shared/schemas';

export interface PlannedAction {
  title: string;
  detail: string;
  ownerRole: string;
  timeframe: string;
  priorityBand: PriorityBand;
}

interface CategoryPlaybook {
  immediate: PlannedAction['title'];
  immediateDetail: string;
  ownerRole: string;
  followUp: string;
  followUpDetail: string;
}

/**
 * Deterministic response playbooks. Actions are proposals only — nothing is
 * dispatched until a coordinator explicitly approves it, which keeps a model
 * (or a malicious report) from triggering field operations on its own.
 */
const CATEGORY_PLAYBOOKS: Record<Category, CategoryPlaybook> = {
  flood: {
    immediate: 'Request water rescue and confirm access route',
    immediateDetail: 'Rescue swimmers or a boat crew, plus the highest dry access road to the reported location.',
    ownerRole: 'Field operations',
    followUp: 'Check upstream rainfall and reservoir release advisory',
    followUpDetail: 'Confirm whether water levels will keep rising before committing ground teams.',
  },
  fire: {
    immediate: 'Dispatch fire service and set an evacuation route',
    immediateDetail: 'Confirm nearest hydrant access, wind direction and a safe assembly point upwind.',
    ownerRole: 'Fire liaison',
    followUp: 'Check cylinder and electricity hazards at the address',
    followUpDetail: 'Gas cylinder or live wiring turns a contained fire into an explosion risk.',
  },
  medical: {
    immediate: 'Dispatch ambulance with a paramedic',
    immediateDetail: 'Confirm the nearest hospital with capacity and communicate the access route.',
    ownerRole: 'Medical coordination',
    followUp: 'Arrange a callback to keep the caller on the line',
    followUpDetail: 'Guidance on keeping the patient stable until the unit arrives.',
  },
  structural: {
    immediate: 'Cordon the building and dispatch a structural engineer',
    immediateDetail: 'Evacuate adjacent structures and keep people clear of the collapse zone.',
    ownerRole: 'Field operations',
    followUp: 'Prepare shelter capacity for displaced residents',
    followUpDetail: 'Estimate how many people will need alternative accommodation tonight.',
  },
  utility: {
    immediate: 'Notify the utility operator to isolate the fault',
    immediateDetail: 'Request an isolation confirmation and an estimated restoration time.',
    ownerRole: 'Infrastructure liaison',
    followUp: 'Check for vulnerable people dependent on power',
    followUpDetail: 'Dialysis, oxygen concentrators and refrigerated medicines are life-critical loads.',
  },
  traffic: {
    immediate: 'Send traffic control and publish an alternate route',
    immediateDetail: 'Prevent secondary collisions; share the diversion with responders.',
    ownerRole: 'Traffic coordination',
    followUp: 'Confirm whether responders can reach the site',
    followUpDetail: 'Blocked access changes which unit can respond first.',
  },
  violence: {
    immediate: 'Notify police and establish a safe approach route',
    immediateDetail: 'Do not send unarmed volunteers into the area; request a police escort.',
    ownerRole: 'Safety lead',
    followUp: 'Open a confidential support referral',
    followUpDetail: 'Offer psychosocial first aid and a private reporting channel.',
  },
  other: {
    immediate: 'Verify the report through two independent sources',
    immediateDetail: 'Call the reporter back and check whether a partner organisation has the same information.',
    ownerRole: 'Duty coordinator',
    followUp: 'Reclassify the report after verification',
    followUpDetail: 'Assign the correct hazard category so the right playbook applies.',
  },
};

const TIMEFRAMES: Record<PriorityBand, { escalation: string; immediate: string; followUp: string }> = {
  S1: { escalation: 'Immediately', immediate: 'Within 15 minutes', followUp: 'Within 1 hour' },
  S2: { escalation: 'Within 15 minutes', immediate: 'Within 1 hour', followUp: 'Within 4 hours' },
  S3: { escalation: 'Within 1 hour', immediate: 'Within 4 hours', followUp: 'Today' },
  S4: { escalation: 'Today', immediate: 'Today', followUp: 'Within 48 hours' },
};

export function buildPlaybook(input: {
  category: Category;
  band: PriorityBand;
  extraction: Extraction;
}): PlannedAction[] {
  const playbook = CATEGORY_PLAYBOOKS[input.category];
  const timeframe = TIMEFRAMES[input.band];
  const actions: PlannedAction[] = [];

  if (input.band === 'S1' || input.band === 'S2') {
    actions.push({
      title: 'Confirm escalation with emergency services',
      detail: 'Log the incident reference and the receiving operator so the hand-off is auditable.',
      ownerRole: 'Duty coordinator',
      timeframe: timeframe.escalation,
      priorityBand: 'S1',
    });
  }

  actions.push({
    title: playbook.immediate,
    detail: playbook.immediateDetail,
    ownerRole: playbook.ownerRole,
    timeframe: timeframe.immediate,
    priorityBand: input.band,
  });

  if (input.extraction.missingInfo.length > 0) {
    actions.push({
      title: 'Call the reporter back to fill information gaps',
      detail: `Still unknown: ${input.extraction.missingInfo.slice(0, 4).join('; ')}.`,
      ownerRole: 'Duty coordinator',
      timeframe: timeframe.immediate,
      priorityBand: input.band,
    });
  }

  actions.push({
    title: playbook.followUp,
    detail: playbook.followUpDetail,
    ownerRole: playbook.ownerRole,
    timeframe: timeframe.followUp,
    priorityBand: input.band,
  });

  if (input.extraction.vulnerableGroups.length > 0) {
    actions.push({
      title: 'Assign a support worker to vulnerable people',
      detail: `Groups identified: ${input.extraction.vulnerableGroups.join(', ')}.`,
      ownerRole: 'Volunteer lead',
      timeframe: timeframe.followUp,
      priorityBand: input.band,
    });
  }

  return actions;
}
