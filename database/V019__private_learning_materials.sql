CREATE TABLE private_material_folder (
  id CHAR(36) NOT NULL,
  workspace_id CHAR(36) NOT NULL,
  name VARCHAR(60) NOT NULL,
  PRIMARY KEY(id),
  UNIQUE(workspace_id,name),
  FOREIGN KEY(workspace_id) REFERENCES learning_workspace(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE private_learning_material (
  id CHAR(36) NOT NULL,
  workspace_id CHAR(36) NOT NULL,
  asset_id CHAR(36) NOT NULL,
  artifact_id CHAR(36) NOT NULL,
  title VARCHAR(160) NOT NULL,
  folder_name VARCHAR(60) NOT NULL DEFAULT '',
  revision INT NOT NULL DEFAULT 1,
  excerpt VARCHAR(512) NOT NULL,
  parser_version VARCHAR(64) NOT NULL,
  parser_note VARCHAR(512) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY(id),
  UNIQUE(asset_id),
  UNIQUE(artifact_id),
  FOREIGN KEY(workspace_id) REFERENCES learning_workspace(id),
  FOREIGN KEY(asset_id) REFERENCES asset_object(id),
  FOREIGN KEY(artifact_id) REFERENCES learning_artifact(id),
  CHECK(revision>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE INDEX ix_material_workspace ON private_learning_material(workspace_id,created_at,id);
