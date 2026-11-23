export interface Page<T> {
  items: T[];
  total: number;
}

export interface PageOptions {
  limit: number;
  offset: number;
}
