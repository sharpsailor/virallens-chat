-- Every upload is its own document, told apart by upload time. Replacing is the user's explicit choice
-- (documents.replaces), so two ready documents may share a name.
drop index documents_one_ready_per_name;
