CREATE TABLE learning_route (
  workspace_id CHAR(36) NOT NULL,
  revision INT NOT NULL,
  mode VARCHAR(16) NOT NULL,
  target_ids VARCHAR(720) NOT NULL,
  bookmark_concept CHAR(36) NULL,
  bookmark_scene VARCHAR(16) NULL,
  bookmark_exercise CHAR(36) NULL,
  PRIMARY KEY(workspace_id),
  FOREIGN KEY(workspace_id) REFERENCES learning_workspace(id),
  FOREIGN KEY(bookmark_concept) REFERENCES concept(id),
  CHECK(revision>0),
  CHECK(mode IN ('GUIDED','DIAGNOSE','APPLY','REVIEW')),
  CHECK(bookmark_exercise IS NULL OR bookmark_scene='practice')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
