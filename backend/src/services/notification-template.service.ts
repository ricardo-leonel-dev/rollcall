import { EntityManager, In } from 'typeorm';
import { AppDataSource } from '../data-source';
import { UserMessageTemplate } from '../entities/UserMessageTemplate';
import { MessageTemplateAction } from '../entities/MessageTemplateAction';
import { recordEvents } from './domain-event.service';

const repo = () => AppDataSource.getRepository(UserMessageTemplate);
const actionRepo = () => AppDataSource.getRepository(MessageTemplateAction);

function toItem(action: MessageTemplateAction, custom: string | null) {
  return {
    actionKey: action.actionKey,
    label: action.label,
    description: action.description,
    placeholders: action.placeholders,
    defaultTemplate: action.defaultTemplate,
    template: custom ?? action.defaultTemplate,
    isCustom: custom !== null,
  };
}

async function findActiveAction(actionKey: unknown) {
  if (typeof actionKey !== 'string') return null;
  return actionRepo().findOne({ where: { actionKey, active: true } });
}

export async function findAllForUser(userId: number) {
  const actions = await actionRepo().find({
    where: { active: true },
    order: { sortOrder: 'ASC', actionKey: 'ASC' },
  });
  const rows = await repo().find({
    where: { userId, actionKey: In(actions.map(a => a.actionKey)) },
  });
  const byKey = new Map(rows.map(r => [r.actionKey, r.template]));
  return actions.map(a => toItem(a, byKey.get(a.actionKey) ?? null));
}

// The owner of a template, locked: two concurrent edits of the same owner
// wait for each other, and each one reads the "before" the previous one
// left. A superadmin owner has no institution to file the event under.
async function lockOwner(em: EntityManager, userId: number): Promise<number | null> {
  const [row] = await em.query(`SELECT institution_id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
  return row?.institution_id ?? null;
}

export async function upsert(userId: number, actionKey: unknown, template: unknown) {
  const action = await findActiveAction(actionKey);
  if (!action) {
    throw Object.assign(new Error(`Acción inválida: ${actionKey}`), { status: 400 });
  }
  if (typeof template !== 'string' || !template.trim()) {
    throw Object.assign(new Error('template es requerido'), { status: 400 });
  }

  // The row and the audit event that describes it are written on the same
  // transaction: the event exists if and only if the template was written.
  const saved = await AppDataSource.transaction(async (em) => {
    const institutionId = await lockOwner(em, userId);
    const current = await em.findOne(UserMessageTemplate, { where: { userId, actionKey: action.actionKey } });

    // The same text again changes nothing: the trail says what changed.
    if (current && current.template === template) return current;

    const before = current ? current.template : null;
    const row = current
      ? Object.assign(current, { template })
      : em.create(UserMessageTemplate, { userId, actionKey: action.actionKey, template });
    const savedRow = await em.save(row);

    if (institutionId !== null) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'UserMessageTemplateChanged',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
        payload: {
          before: { actionKey: action.actionKey, template: before },
          after: { actionKey: action.actionKey, template },
        },
      }]);
    }
    return savedRow;
  });
  return toItem(action, saved.template);
}

export async function restoreDefault(userId: number, actionKey: string) {
  const action = await findActiveAction(actionKey);
  if (!action) {
    throw Object.assign(new Error(`Acción no encontrada: ${actionKey}`), { status: 404 });
  }

  await AppDataSource.transaction(async (em) => {
    const institutionId = await lockOwner(em, userId);
    const current = await em.findOne(UserMessageTemplate, { where: { userId, actionKey: action.actionKey } });

    // Nothing to restore: the user is already on the default.
    if (!current) return;

    await em.delete(UserMessageTemplate, { userId, actionKey: action.actionKey });
    if (institutionId !== null) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'UserMessageTemplateChanged',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
        payload: {
          before: { actionKey: action.actionKey, template: current.template },
          after: { actionKey: action.actionKey, template: null },
        },
      }]);
    }
  });

  return toItem(action, null);
}