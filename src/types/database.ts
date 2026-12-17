export type AppRole = 'super_admin' | 'admin' | 'user';
export type AccountStatus = 'active' | 'pending' | 'suspended';
export type GroupRole = 'leader' | 'member';
export type MessageType = 'text' | 'image' | 'video' | 'audio' | 'voice' | 'document' | 'location' | 'system';
export type StatusPrivacy = 'everyone' | 'contacts' | 'selected';
export type CallType = 'voice' | 'video';
export type CallStatus = 'initiated' | 'ringing' | 'accepted' | 'rejected' | 'missed' | 'ended' | 'failed';

export interface DepartmentRecord {
  id: string;
  name: string;
  code: string;
  logo_url: string | null;
  primary_color?: string;
  created_by?: string | null;
  is_active: boolean;
  created_at?: string;
}

export interface Profile {
  id: string;
  full_name: string;
  username?: string | null;
  admission_number: string;
  admission_number_normalized?: string;
  serial_number?: number | null;
  phone_number: string;
  email?: string | null;
  avatar_url: string | null;
  about: string;
  department: string;
  department_id?: string | null;
  programme_level: string | null;
  is_lecturer?: boolean;
  courses_taught?: string[];
  staff_code?: string | null;
  is_verified: boolean;
  account_status: AccountStatus;
  is_online: boolean;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LecturerInvite {
  id: string;
  full_name: string;
  staff_code: string;
  email: string | null;
  courses_taught: string[];
  department_id?: string | null;
  programme_level?: string | null;
  claimed_by: string | null;
  created_by: string | null;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface StudentRosterRow {
  serial_number: number;
  full_name: string;
  admission_number: string;
  admission_number_normalized?: string;
  avatar_url: string | null;
  updated_at?: string;
}

export interface AppReleaseRecord {
  id: string;
  version_name: string;
  release_notes: string;
  storage_path: string;
  file_name: string;
  file_size_bytes: number | null;
  uploaded_by: string | null;
  is_active: boolean;
  download_count: number;
  created_at: string;
}

export interface UserRoleRow {
  id: string;
  user_id: string;
  role: AppRole;
  granted_by: string | null;
  created_at: string;
}

export interface UserPreferences {
  user_id: string;
  theme: 'light' | 'dark' | 'system';
  show_online_status: boolean;
  show_last_seen: boolean;
  read_receipts_enabled: boolean;
  default_status_privacy: StatusPrivacy;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  push_messages: boolean;
  push_groups: boolean;
  push_documents: boolean;
  push_calls: boolean;
  push_status: boolean;
  updated_at?: string;
}

export interface ConversationSummary {
  id: string;
  conversation_type: 'direct' | 'group';
  title: string | null;
  avatar_url: string | null;
  last_message_id: string | null;
  last_message_at: string | null;
  disappearing_seconds?: number | null;
  created_at: string;
  other_user?: Profile | null;
  group?: GroupInfo | null;
  last_message?: MessageRecord | null;
  member_state?: {
    is_pinned: boolean;
    is_archived: boolean;
    muted_until: string | null;
    cleared_at: string | null;
    member_role: 'member' | 'moderator' | 'owner';
  };
  unread_count: number;
}

export interface MessageAttachment {
  id: string;
  message_id: string;
  uploaded_by: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  signed_url?: string;
}

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  reaction: string;
}

export interface MessageReceipt {
  id: string;
  message_id: string;
  user_id: string;
  delivered_at: string | null;
  read_at: string | null;
}

export interface MessageRecord {
  id: string;
  conversation_id: string;
  sender_id: string;
  message_type: MessageType;
  body: string | null;
  reply_to_message_id: string | null;
  forwarded_from_message_id: string | null;
  is_edited: boolean;
  edited_at: string | null;
  is_deleted_for_everyone: boolean;
  deleted_at: string | null;
  expires_at?: string | null;
  client_msg_id?: string | null;
  created_at: string;
  sender?: Profile | null;
  attachments?: MessageAttachment[];
  reactions?: MessageReaction[];
  receipts?: MessageReceipt[];
  local_status?: 'pending' | 'sending' | 'failed' | 'sent';
}

export interface GroupInfo {
  id: string;
  conversation_id: string | null;
  name: string;
  description: string;
  avatar_url: string | null;
  created_by: string | null;
  department_id?: string | null;
  programme_level?: string | null;
  join_approval_required: boolean;
  is_private?: boolean;
  invite_code: string | null;
  is_announcement_group: boolean;
  is_active: boolean;
  pinned_message_id?: string | null;
  created_at: string;
  member_count?: number;
  my_group_role?: GroupRole | null;
}

export interface GroupMemberRow {
  id: string;
  group_id: string;
  user_id: string;
  group_role: GroupRole;
  joined_at: string;
  profile?: Profile;
}

export interface StatusRecord {
  id: string;
  user_id: string;
  status_type: 'text' | 'image' | 'video';
  text_content: string | null;
  storage_path: string | null;
  caption: string | null;
  background_color: string | null;
  privacy: StatusPrivacy;
  department_id?: string | null;
  programme_level?: string | null;
  expires_at: string;
  created_at: string;
  profile?: Profile;
  views_count?: number;
  viewed_by_me?: boolean;
  likes_count?: number;
  liked_by_me?: boolean;
  my_reaction?: string | null;
  reaction_counts?: Record<string, number>;
  signed_url?: string;
}

export interface DocumentCategory {
  id: string;
  name: string;
  description: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  description: string;
  category_id: string | null;
  department_id?: string | null;
  programme_level?: string | null;
  storage_path: string;
  original_file_name: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  uploaded_by: string | null;
  is_published: boolean;
  is_pinned: boolean;
  download_count: number;
  created_at: string;
  updated_at: string;
  category?: DocumentCategory | null;
  uploader?: Profile | null;
}

export interface PendingStudentMessage {
  id: string;
  sender_id: string;
  department_id: string | null;
  programme_level: string;
  target_admission_number: string | null;
  target_full_name: string;
  body: string;
  status: 'pending' | 'delivered';
  created_at: string;
}

export interface NotificationRecord {
  id: string;
  recipient_id: string;
  actor_id: string | null;
  notification_type:
    | 'message'
    | 'group_message'
    | 'mention'
    | 'reaction'
    | 'reply'
    | 'status'
    | 'document'
    | 'group_invite'
    | 'announcement'
    | 'call'
    | 'system';
  title: string;
  body: string;
  entity_type: string | null;
  entity_id: string | null;
  department_id?: string | null;
  programme_level?: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface CallRecord {
  id: string;
  conversation_id: string | null;
  caller_id: string;
  callee_id: string | null;
  call_type: CallType;
  call_status: CallStatus;
  department_id?: string | null;
  programme_level?: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  caller?: Profile | null;
  callee?: Profile | null;
}

export interface ReportRecord {
  id: string;
  reporter_id: string;
  reported_user_id: string | null;
  message_id: string | null;
  group_id: string | null;
  department_id?: string | null;
  programme_level?: string | null;
  reason: string;
  details: string;
  report_status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export type MainTab =
  | 'chats'
  | 'groups'
  | 'status'
  | 'calls'
  | 'documents'
  | 'directory'
  | 'notifications'
  | 'lecturer'
  | 'profile'
  | 'admin';
