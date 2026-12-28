# Picture search (Phase 12.3)

Take or choose a photo of a shoe, or start from a product, and see the products of this shop that look most like it, with price, sizes and stock.
It says which pictures look alike. It does not say that a shoe is the same model, its size, its material or that it is genuine.

## How it works

```
photo -> browser: turned upright, checked, 224 x 224 -> model in a Web Worker -> 768 small numbers
      -> POST /api/w/[slug]/visual/search (numbers only) -> compared with this shop's numbers -> today's price and stock
```

- **The photo never leaves the device.** It is held in the page and gone when it is left. The server gets 768 bytes, from which no photo can be made.
- **The model** is downloaded once by a browser (94 MB) from the shop's own address and kept there. It is checked against a fixed SHA-256.
- **The comparison** is exact (cosine) over the shop's pictures, in the server's memory. No vector database.
- **Likeness** is shown as "Looks very alike", "Looks alike" or "A little alike". It is not a percentage or a chance. Below 0.6 nothing is shown.
- Filters: category, brand, branch, size system, size, colour, price, in stock. Staff see only what they may see in stock search.
- It needs the internet. Offline billing neither has nor needs it.

## The model

[Marqo FashionSigLIP](https://huggingface.co/Marqo/marqo-fashionSigLIP), the image half, 8-bit ONNX, **Apache License 2.0**. Run by
[onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT). It was not trained further, and no shop picture is used for training.

Chosen on real product photos: 500 shoes of the [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html) dataset (CC BY 4.0), one photo as
the catalogue, another view as the question. We do not know whether these photos were part of the training of any of the models.

| Model (8-bit) | Right shoe first | In the first 5 | In the first 10 | MRR | Size |
| --- | --- | --- | --- | --- | --- |
| **Marqo FashionSigLIP** | **86%** | **91%** | **93%** | **0.89** | 94 MB |
| SigLIP base | 80% | 90% | 93% | 0.85 | |
| FashionCLIP | 67% | 80% | 84% | 0.73 | 87 MB |
| CLIP B/32 | 43% | 59% | 68% | 0.52 | 89 MB |
| DINOv2 small | 41% | 51% | 58% | 0.47 | 25 MB |
| TinyCLIP | 35% | 49% | 56% | 0.42 | 24 MB |

MobileCLIP (research licence) and DINOv3 (its own licence) were left out. Of the first five results, 46% were of the same kind of shoe (Precision@5).

**Difficult photos** (50 photos made worse on purpose, 120 shoes): plain 94%, dark 80%, turned 88%, partly hidden 88%, blurred 58%, very blurred 10%, busy background
66%, the same after "Choose a part" 88%. The page warns about dark, very bright, blurred and empty photos.

**In Chrome on one computer:** preparing took about 1 second a picture; from choosing a photo to the answer 1.1 seconds. Phones are slower and were not
measured. On the server, a search over 6,000 pictures took about 0.05 seconds, up to 0.35 with a filter that fits little, and 0.6 to 0.9 the first time.

## Preparing the pictures

1. The owner opens "Picture search" and presses "Prepare". Nothing is read before that.
2. The owner's browser reads each product picture (one small version each) and saves its numbers. It shows the progress, can be stopped, and goes on where it stopped.
3. New pictures are added by themselves on a device that already has the model, from this page or the product page.
4. A replaced picture is a new one. A deleted picture or product loses its numbers. A picture that fails is tried 3 times, then listed with "Try again".
5. "Turn off" deletes all numbers of the shop.

Numbers carry the shop, product, picture and model. A new model has a new name: old numbers are ignored and removed, and the pictures are prepared again.

## Setting it up

`npm run build` fetches the model into `public/models/` (not in Git). By hand: `npm run vision:model`. If it cannot be fetched, the build goes on and picture
search says that the model is missing. To change the model, edit the pinned address, size and hash in `src/lib/visual/model.ts`, and raise its `id`.

## Free limits

| | |
| --- | --- |
| Hosting | Each new browser downloads 94 MB once. 100 GB a month, as on Vercel's free plan, is about 1,000 browsers. That plan is for non-commercial use only. |
| Cloudinary | One small version of each picture, once. |
| MongoDB | About 1 KB for each picture. |
| AI service | Not used. |

## When something is wrong

| | |
| --- | --- |
| "not set up on this server" | Run `npm run vision:model` and build again. |
| "arrived damaged" | A proxy changed the file, or the download broke. Try again. |
| "This device cannot search by picture" | Too little memory or an old browser. |
| Wrong shoes come first | One shoe, from the side, plain background, good light; or "Choose a part". |
| A product never shows up | It has no picture, or its pictures are not prepared. See the list on the page. |

## To check by hand

- [ ] On a real phone: camera, first download on mobile data, time for one search
- [ ] In Safari on an iPhone, and in Firefox
- [ ] With 20 photos of shoes from the shelf: how often is the right one among the first five?
- [ ] That the camera light goes out when the window is closed
