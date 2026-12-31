export interface CommitMeta {
  authorId: string;
  authorName: string;
  authorEmail: string;
  message: string;
}

export interface Revision {
  /** commit SHA (git) or revision UUID (s3) */
  id: string;
  message: string;
  authorId: string;
  authorName: string;
  timestamp: Date;
}

export interface TreeNode {
  /** relative path within workspace */
  path: string;
  /** file/dir name */
  name: string;
  type: 'file' | 'directory';
  children?: TreeNode[];
}

export interface DiffResult {
  oldContent: string;
  newContent: string;
  hunks: DiffHunk[];
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  content: string;
}

export interface PaginationOpts {
  limit?: number;
  offset?: number;
}
