
from io import BytesIO

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

router = APIRouter(prefix="/photo-depth", tags=["Photo-to-Depth"])

MAX_FILE_SIZE = 10 * 1024 * 1024
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}


@router.post("/analyze")
async def analyze_photo_depth(
    image: UploadFile = File(...),
    reference_height_cm: float = Form(...),
    reference_height_pixels: float = Form(...),
    water_depth_pixels: float = Form(...),
):
    """
    Estimate water depth using a user-provided image scale.

    This is a calibrated pixel-ratio estimate, not an AI prediction.
    """

    if reference_height_cm <= 0:
        raise HTTPException(
            status_code=400,
            detail="Reference height must be greater than zero.",
        )

    if reference_height_pixels <= 0:
        raise HTTPException(
            status_code=400,
            detail="Reference pixel height must be greater than zero.",
        )

    if water_depth_pixels < 0:
        raise HTTPException(
            status_code=400,
            detail="Water depth pixels cannot be negative.",
        )

    contents = await image.read()

    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image must be smaller than 10 MB.",
        )

    try:
        photo = Image.open(BytesIO(contents))
        photo.verify()

        photo = Image.open(BytesIO(contents))

        if photo.format not in ALLOWED_FORMATS:
            raise HTTPException(
                status_code=415,
                detail="Only JPEG, PNG and WEBP images are supported.",
            )

        width, height = photo.size

    except UnidentifiedImageError:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file is not a valid image.",
        )
    except OSError:
        raise HTTPException(
            status_code=400,
            detail="Unable to read the uploaded image.",
        )

    if reference_height_pixels > max(width, height):
        raise HTTPException(
            status_code=400,
            detail="Reference pixel height exceeds the image dimensions.",
        )

    if water_depth_pixels > max(width, height):
        raise HTTPException(
            status_code=400,
            detail="Water depth pixels exceed the image dimensions.",
        )

    cm_per_pixel = reference_height_cm / reference_height_pixels
    estimated_depth_cm = water_depth_pixels * cm_per_pixel

    return {
        "status": "success",
        "method": "CALIBRATED_PIXEL_RATIO",
        "provenance": "USER_UPLOADED_IMAGE_AND_USER_PROVIDED_SCALE",
        "image": {
            "width": width,
            "height": height,
            "format": photo.format,
        },
        "calibration": {
            "reference_height_cm": reference_height_cm,
            "reference_height_pixels": reference_height_pixels,
            "cm_per_pixel": round(cm_per_pixel, 4),
        },
        "estimate": {
            "water_depth_cm": round(estimated_depth_cm, 2),
            "water_depth_m": round(estimated_depth_cm / 100, 3),
            "confidence": "NOT_VALIDATED",
        },
        "limitations": [
            "Requires a visible reference object with known dimensions.",
            "Reference and water measurements must be in the same image plane.",
            "Perspective distortion can cause significant errors.",
            "This is an approximate geometric estimate, not a validated AI measurement.",
        ],
    }
