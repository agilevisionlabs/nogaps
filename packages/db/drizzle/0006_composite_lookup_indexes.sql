DROP INDEX "api_keys_key_hash_idx";--> statement-breakpoint
CREATE INDEX "workspace_members_user_id_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "comments_workspace_id_parent_id_idx" ON "comments" USING btree ("workspace_id","parent_id");--> statement-breakpoint
CREATE INDEX "attachments_workspace_id_file_path_idx" ON "attachments" USING btree ("workspace_id","file_path");--> statement-breakpoint
CREATE INDEX "attachments_workspace_id_page_id_idx" ON "attachments" USING btree ("workspace_id","page_id");--> statement-breakpoint
CREATE INDEX "page_permissions_workspace_id_principal_id_principal_type_idx" ON "page_permissions" USING btree ("workspace_id","principal_id","principal_type");--> statement-breakpoint
CREATE INDEX "share_links_page_id_mode_idx" ON "share_links" USING btree ("page_id","mode");--> statement-breakpoint
CREATE INDEX "share_links_workspace_id_page_id_idx" ON "share_links" USING btree ("workspace_id","page_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_workspace_id_endpoint_id_delivered_at_idx" ON "webhook_deliveries" USING btree ("workspace_id","webhook_endpoint_id","delivered_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "github_sync_runs_workspace_id_integration_id_started_at_idx" ON "github_sync_runs" USING btree ("workspace_id","integration_id","started_at" DESC NULLS FIRST);