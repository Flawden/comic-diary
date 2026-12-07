CREATE FUNCTION reader_progress_bounds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.completed > (SELECT count(*) FROM reader_pages WHERE edition_id=NEW.edition_id) THEN RAISE EXCEPTION 'reader progress exceeds edition'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_progress_bounded BEFORE INSERT OR UPDATE ON reader_progress FOR EACH ROW EXECUTE FUNCTION reader_progress_bounds();
