import express from "express";

import {
  searchInspectionDocuments,
  syncReturnDocumentLinesController,
  updateReturnLineQuantity, getRecentReturnNotesController,
} from "../controllers/returnsController.js";



import {
  createReturnNotePdfController,
  downloadReturnNotePdfController,
  listReturnNotesController,
} from "../templates/returnNotePdfController.js";

import {
  authMiddleware,
} from "../middleware/authMiddleware.js";

const router = express.Router();

router.get(
  "/recent-notes",
  authMiddleware,
  getRecentReturnNotesController
);

router.get(
  "/search",
  authMiddleware,
  searchInspectionDocuments
);

router.post(
  "/:tipo/:guid/lines/sync",
  authMiddleware,
  syncReturnDocumentLinesController
);

router.patch(
  "/:tipo/:guid/lines/:lineId",
  authMiddleware,
  updateReturnLineQuantity
);

router.post(
  "/:tipo/:guid/notes",
  authMiddleware,
  createReturnNotePdfController
);

router.get(
  "/:tipo/:guid/notes",
  authMiddleware,
  listReturnNotesController
);

router.get(
  "/:tipo/:guid/notes/:noteId/pdf",
  authMiddleware,
  downloadReturnNotePdfController
);

export default router;