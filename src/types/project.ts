export interface ProjectEntry {
  id: string;
  no: string;
  projectName: string;
  description: string;
  sourceFolder: string;
  tnsName: string;
  hostServer: string;
  serviceName: string;
  port: string;
  /** Comma / semicolon separated list of DB users. */
  dbUsers: string;
  /** Comma / semicolon separated list of tablespaces. */
  tablespace: string;
  dbaUsername: string;
  /** DPAPI-encrypted (prefix ENC:DPAPI:) or empty. */
  dbaPassword: string;
  personInCharge: string;
  notes: string;
  notes2: string;
  sortOrder: number;
  isDeleted: boolean;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Row returned by the Excel importer (no id / flags). */
export type ProjectRow = Omit<
  ProjectEntry,
  'id' | 'sortOrder' | 'isDeleted' | 'deletedAt' | 'createdAt' | 'updatedAt'
>;

export interface ProjectCleanupSettings {
  backupRootDirectory: string;
  enableBackupFolder: boolean;
  enableBackupDatabase: boolean;
  enableDeleteFolder: boolean;
  enableDeleteUsers: boolean;
  enableDeleteTablespace: boolean;
  defaultDbaUser: string;
}

export type ImportMode = 'overwrite' | 'skip' | 'append';

export interface OracleTarget {
  hostServer: string;
  serviceName: string;
  port: string;
  tnsName: string;
  dbaUsername: string;
  dbaPassword: string;
}

export interface ProjectCleanupRequest {
  projectName: string;
  sourceFolder: string;
  target: OracleTarget;
  users: string[];
  tablespaces: string[];
  backupRootDirectory: string;
  enableBackupFolder: boolean;
  enableBackupDatabase: boolean;
  enableDeleteFolder: boolean;
  enableDeleteUsers: boolean;
  enableDeleteTablespace: boolean;
  continueWithoutBackup: boolean;
}

export interface ProjectCleanupProgress {
  percent: number;
  step: string;
  message: string;
  isError: boolean;
  done: boolean;
  success: boolean;
  backupDir: string;
}

export interface OracleClientStatus {
  available: boolean;
  message: string;
}

export interface OracleObjects {
  users: string[];
  tablespaces: string[];
}

export const DEFAULT_CLEANUP_SETTINGS: ProjectCleanupSettings = {
  backupRootDirectory: '',
  enableBackupFolder: true,
  enableBackupDatabase: true,
  enableDeleteFolder: true,
  enableDeleteUsers: true,
  enableDeleteTablespace: true,
  defaultDbaUser: 'SYSTEM',
};
