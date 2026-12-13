-- AlterTable
ALTER TABLE "live_boards" ADD COLUMN     "pptVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "slides" JSONB,
ADD COLUMN     "slidesVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "external_board_meetings" ADD COLUMN     "pptVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "slides" JSONB,
ADD COLUMN     "slidesVersion" INTEGER NOT NULL DEFAULT 0;
