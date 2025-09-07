-- CreateTable
CREATE TABLE \"email_accounts\" (
    \"id\" TEXT NOT NULL PRIMARY KEY,
    \"accountName\" TEXT NOT NULL,
    \"imapHost\" TEXT NOT NULL,
    \"imapPort\" INTEGER NOT NULL,
    \"username\" TEXT NOT NULL,
    \"password\" TEXT NOT NULL,
    \"useSSL\" BOOLEAN NOT NULL DEFAULT true,
    \"isActive\" BOOLEAN NOT NULL DEFAULT true,
    \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \"updatedAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE \"emails\" (
    \"id\" TEXT NOT NULL PRIMARY KEY,
    \"messageId\" TEXT NOT NULL,
    \"subject\" TEXT,
    \"from\" TEXT NOT NULL,
    \"to\" TEXT,
    \"cc\" TEXT,
    \"bcc\" TEXT,
    \"date\" DATETIME NOT NULL,
    \"textContent\" TEXT,
    \"htmlContent\" TEXT,
    \"folder\" TEXT NOT NULL,
    \"isRead\" BOOLEAN NOT NULL DEFAULT false,
    \"isFlagged\" BOOLEAN NOT NULL DEFAULT false,
    \"size\" INTEGER,
    \"accountId\" TEXT NOT NULL,
    \"rawHeaders\" TEXT,
    \"inReplyTo\" TEXT,
    \"references\" TEXT,
    \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \"updatedAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \"emails_accountId_fkey\" FOREIGN KEY (\"accountId\") REFERENCES \"email_accounts\" (\"id\") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE \"email_attachments\" (
    \"id\" TEXT NOT NULL PRIMARY KEY,
    \"filename\" TEXT NOT NULL,
    \"contentType\" TEXT NOT NULL,
    \"size\" INTEGER NOT NULL,
    \"r2Key\" TEXT NOT NULL,
    \"r2Bucket\" TEXT NOT NULL,
    \"r2Url\" TEXT,
    \"contentId\" TEXT,
    \"disposition\" TEXT,
    \"emailId\" TEXT NOT NULL,
    \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT \"email_attachments_emailId_fkey\" FOREIGN KEY (\"emailId\") REFERENCES \"emails\" (\"id\") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE \"sync_histories\" (
    \"id\" TEXT NOT NULL PRIMARY KEY,
    \"accountId\" TEXT NOT NULL,
    \"folder\" TEXT NOT NULL,
    \"startDate\" DATETIME,
    \"endDate\" DATETIME,
    \"status\" TEXT NOT NULL,
    \"totalEmails\" INTEGER NOT NULL DEFAULT 0,
    \"newEmails\" INTEGER NOT NULL DEFAULT 0,
    \"errorCount\" INTEGER NOT NULL DEFAULT 0,
    \"errorMessage\" TEXT,
    \"startedAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \"completedAt\" DATETIME,
    \"duration\" INTEGER,
    CONSTRAINT \"sync_histories_accountId_fkey\" FOREIGN KEY (\"accountId\") REFERENCES \"email_accounts\" (\"id\") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX \"email_accounts_accountName_key\" ON \"email_accounts\"(\"accountName\");

-- CreateIndex
CREATE UNIQUE INDEX \"emails_messageId_key\" ON \"emails\"(\"messageId\");

-- CreateIndex
CREATE INDEX \"emails_accountId_folder_idx\" ON \"emails\"(\"accountId\", \"folder\");

-- CreateIndex
CREATE INDEX \"emails_accountId_date_idx\" ON \"emails\"(\"accountId\", \"date\");

-- CreateIndex
CREATE INDEX \"emails_messageId_idx\" ON \"emails\"(\"messageId\");

-- CreateIndex
CREATE UNIQUE INDEX \"email_attachments_r2Key_key\" ON \"email_attachments\"(\"r2Key\");

-- CreateIndex
CREATE INDEX \"email_attachments_emailId_idx\" ON \"email_attachments\"(\"emailId\");

-- CreateIndex
CREATE INDEX \"email_attachments_r2Key_idx\" ON \"email_attachments\"(\"r2Key\");

-- CreateIndex
CREATE INDEX \"sync_histories_accountId_startedAt_idx\" ON \"sync_histories\"(\"accountId\", \"startedAt\");