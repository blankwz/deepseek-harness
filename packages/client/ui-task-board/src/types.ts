/**
 * Shared types for @deepseek-ai/dsh-client-ui-task-board.
 * Used by both Host (node:sqlite store + HTTP API + tools) and Client (React Kanban UI).
 */

export type TaskStatus = 'todo' | 'doing' | 'review' | 'failed' | 'done'
export type TaskPriority = 'urgent' | 'high' | 'medium' | 'low'
export type TaskType = 'feature' | 'bug' | 'optimize' | 'research' | 'chore'
export type ReviewStatus = 'none' | 'pending' | 'approved' | 'rejected'
export type VerificationStatus = 'unproven' | 'passed' | 'failed'
export type CommentAuthorType = 'human' | 'agent' | 'system'
export type ArchiveDirection = 'user_input' | 'agent_output'
export type AssigneeType = 'unassigned' | 'model' | 'bot'
export type TaskSource =
  | 'dsh_chat'
  | 'kanban_ui'
  | 'mcp'
  | 'github_issue'
  | 'im_feishu'
  | 'im_dingtalk'
  | 'im_telegram'
  | 'im_wecom'
  | 'im_slack'
  | 'im_discord'
  | 'linear'
  | 'jira'
  | 'sentry'
  | 'email'
  | 'webhook'
  | 'legacy_md'

export type ActionCardKind = 'approval' | 'single_select' | 'multi_select' | 'confirm_input'
export type ActionCardStatus = 'pending' | 'answered' | 'expired' | 'cancelled'
export type ActionCardUrgency = 'normal' | 'high' | 'critical'

export interface ActionCardOption {
  readonly id: string
  readonly label: string
  readonly description?: string | undefined
  readonly recommended?: boolean | undefined
  readonly style?: 'primary' | 'danger' | 'default' | undefined
}

export interface ImDeliveryRecord {
  readonly targetId: string
  readonly channel: string
  readonly label: string
  readonly messageId?: string | undefined
  readonly status: 'sent' | 'failed' | 'notified_closed' | 'notified_expired'
  readonly sentAt: string
}

export interface ImOutboundTarget {
  readonly id: string
  readonly channel: 'feishu' | 'dingtalk' | 'telegram' | 'wecom' | 'slack' | 'discord' | 'webhook'
  readonly label: string
  readonly url: string
  readonly enabled: boolean
  readonly signingSecret?: string | undefined
  readonly chatId?: string | undefined
}

export interface ActionCardRecord {
  readonly id: string
  readonly taskId: string
  readonly projectId: string
  readonly projectName: string
  readonly sessionId: string
  readonly kind: ActionCardKind
  readonly title: string
  readonly prompt: string
  readonly urgency: ActionCardUrgency
  readonly options: readonly ActionCardOption[]
  readonly allowCustomInput: boolean
  readonly minSelect: number
  readonly maxSelect: number
  readonly status: ActionCardStatus
  readonly selectedOptions: readonly string[]
  readonly customNote: string
  readonly answeredBy: string
  readonly answeredAt: string
  readonly expiresAt: string
  readonly imDeliveries: readonly ImDeliveryRecord[]
  readonly createdAt: string
  readonly updatedAt: string
}

export interface CreateActionCardInput {
  readonly taskId?: string | undefined
  readonly projectId?: string | undefined
  readonly sessionId?: string | undefined
  readonly kind: ActionCardKind
  readonly title: string
  readonly prompt?: string | undefined
  readonly urgency?: ActionCardUrgency | undefined
  readonly options?: readonly ActionCardOption[] | undefined
  readonly allowCustomInput?: boolean | undefined
  readonly minSelect?: number | undefined
  readonly maxSelect?: number | undefined
  readonly expiresAt?: string | undefined
  readonly actor?: string | undefined
}

export interface RespondActionCardInput {
  readonly selectedOptions?: readonly string[] | undefined
  readonly customNote?: string | undefined
  readonly answeredBy?: string | undefined
}

export interface BoardSettings {
  readonly mcpEnabled: boolean
  readonly mcpToken: string
  readonly webhookSecret: string
  readonly githubAutoWriteback: boolean
  readonly defaultIngestProjectId: string
  readonly notifyOtherChannelsOnResolve: boolean
  readonly defaultActionTtlMinutes: number
  readonly imOutboundTargets: readonly ImOutboundTarget[]
}

export interface AssigneeOption {
  readonly type: 'model' | 'bot'
  readonly id: string
  readonly label: string
  readonly provider?: string | undefined
  readonly description?: string | undefined
  readonly badge?: string | undefined
}

export interface AssigneeCatalog {
  readonly models: readonly AssigneeOption[]
  readonly bots: readonly AssigneeOption[]
}

export type TaskBoardErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_REQUIRED'
  | 'TASK_NOT_FOUND'
  | 'TASK_INVALID_ARGUMENT'
  | 'TASK_DEPENDENCY_CYCLE'
  | 'TASK_BLOCKED_BY_DEPENDENCIES'
  | 'TASK_INVALID_TRANSITION'
  | 'TASK_REVIEW_REQUIRED'
  | 'TASK_REVIEW_NOT_PENDING'
  | 'TASK_REVIEW_NOTE_REQUIRED'
  | 'ACTION_NOT_FOUND'
  | 'ACTION_ALREADY_RESOLVED'
  | 'ACTION_INVALID_SELECTION'

export class TaskBoardError extends Error {
  readonly code: TaskBoardErrorCode
  readonly details?: Record<string, unknown> | undefined

  constructor(code: TaskBoardErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'TaskBoardError'
    this.code = code
    this.details = details
  }
}

export interface ProjectRecord {
  readonly id: string
  readonly name: string
  readonly cwd: string
  readonly workspaceId: string
  readonly gitRemote: string
  readonly githubRepo: string
  readonly createdAt: string
}

export interface NextTaskTemplate {
  readonly title: string
  readonly description?: string
  readonly acceptanceCriteria?: string
  readonly priority?: TaskPriority
  readonly taskType?: TaskType
  readonly assignee?: string
  readonly requiresReview?: boolean
  readonly maxRetries?: number
  readonly verificationCommand?: string
  readonly nextTaskTemplate?: NextTaskTemplate | null
}

export interface TaskRecord {
  readonly id: string
  readonly projectId: string
  readonly title: string
  readonly description: string
  readonly acceptanceCriteria: string
  readonly status: TaskStatus
  readonly priority: TaskPriority
  readonly taskType: TaskType
  readonly assignee: string
  readonly assigneeType: AssigneeType
  readonly assigneeId: string
  readonly assigneeLabel: string
  readonly sessionId: string
  readonly requiresReview: boolean
  readonly reviewStatus: ReviewStatus
  readonly reviewNote: string
  readonly retryCount: number
  readonly maxRetries: number
  readonly lastError: string
  readonly nextTaskTemplate: NextTaskTemplate | null
  readonly chainedTaskId: string
  readonly verificationCommand: string
  readonly verificationStatus: VerificationStatus
  readonly resultSummary: string
  readonly source: TaskSource
  readonly sourceRef: string
  readonly sourceUrl: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface TaskView extends TaskRecord {
  readonly projectName: string
  readonly projectWorkspaceId: string
  readonly blockedBy: readonly string[]
  readonly unresolvedBlockers: readonly string[]
  readonly unblocks: readonly string[]
  readonly isReady: boolean
  readonly dagDepth: number
}

export interface TaskComment {
  readonly id: number
  readonly taskId: string
  readonly authorType: CommentAuthorType
  readonly authorName: string
  readonly content: string
  readonly createdAt: string
}

export interface TaskAuditEntry {
  readonly id: number
  readonly taskId: string
  readonly actor: string
  readonly action: string
  readonly fromStatus: TaskStatus | null
  readonly toStatus: TaskStatus | null
  readonly detail: Record<string, unknown> | null
  readonly createdAt: string
}

export interface ConversationArchiveRecord {
  readonly id: number
  readonly sessionId: string
  readonly workspace: string
  readonly direction: ArchiveDirection
  readonly content: string
  readonly createdAt: string
}

export interface CreateTaskInput {
  readonly projectId: string
  readonly title: string
  readonly description?: string | undefined
  readonly acceptanceCriteria?: string | undefined
  readonly priority?: TaskPriority | undefined
  readonly taskType?: TaskType | undefined
  readonly assignee?: string | undefined
  readonly assigneeType?: AssigneeType | undefined
  readonly assigneeId?: string | undefined
  readonly assigneeLabel?: string | undefined
  readonly sessionId?: string | undefined
  readonly requiresReview?: boolean | undefined
  readonly maxRetries?: number | undefined
  readonly verificationCommand?: string | undefined
  readonly nextTaskTemplate?: NextTaskTemplate | null | undefined
  readonly dependsOn?: readonly string[] | undefined
  readonly actor?: string | undefined
  readonly explicitId?: string | undefined
  readonly initialStatus?: TaskStatus | undefined
  readonly source?: TaskSource | undefined
  readonly sourceRef?: string | undefined
  readonly sourceUrl?: string | undefined
}

export interface UpdateTaskInput {
  readonly title?: string | undefined
  readonly description?: string | undefined
  readonly acceptanceCriteria?: string | undefined
  readonly priority?: TaskPriority | undefined
  readonly taskType?: TaskType | undefined
  readonly assignee?: string | undefined
  readonly assigneeType?: AssigneeType | undefined
  readonly assigneeId?: string | undefined
  readonly assigneeLabel?: string | undefined
  readonly sessionId?: string | undefined
  readonly requiresReview?: boolean | undefined
  readonly maxRetries?: number | undefined
  readonly verificationCommand?: string | undefined
  readonly verificationStatus?: VerificationStatus | undefined
  readonly nextTaskTemplate?: NextTaskTemplate | null | undefined
  readonly actor?: string | undefined
}

export interface TransitionOutcome {
  readonly task: TaskView
  readonly retried?: boolean
  readonly chainedTask?: TaskView | null
}

export interface BoardSnapshot {
  readonly project: ProjectRecord | null
  readonly projects: readonly ProjectRecord[]
  readonly tasks: readonly TaskView[]
  readonly counts: {
    readonly total: number
    readonly ready: number
    readonly todo: number
    readonly doing: number
    readonly review: number
    readonly failed: number
    readonly done: number
  }
}
