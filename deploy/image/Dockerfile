# The AxiomRivet application image: the web application, the rule engine, Lean and the embedding
# model, built on the server by deploy/install.sh (docs/DEPLOY.md). Every input is pinned: base
# images by index digest, downloads by SHA-256 (`ADD --checksum`), npm packages and Rust crates
# by their lockfiles, Debian packages by a dated snapshot of the archive, whose signed index fixes
# every package's digest. tests/unit/deploy-pins.test.ts keeps these pins equal to the others of
# the repository (install.sh, src/lib/search/pins.json, lean/lean-toolchain).
#
# No `# syntax=` line: the Dockerfile frontend built into the host's BuildKit is used, so that no
# unpinned frontend image is pulled.
#
# A build behind a proxy that re-signs TLS passes its root certificate as the build secret
# `build_ca` (deploy/axiomrivet.conf.example, AXR_BUILD_CA); it is never stored in a layer.

# Debian packages as the archive stood at this instant (trixie, its updates and security).
ARG DEBIAN_SNAPSHOT=20261201T000000Z

# ---------------------------------------------------------------------------------------------
# The rule engine, compiled with a pinned Rust toolchain and the crates of engine/Cargo.lock.
FROM docker.io/library/rust:1.97-slim-trixie@sha256:8e8cf8f7fd54a2d23d5a743b3a03f56e26b6c774276c33fa0595111704ebb15c AS engine
WORKDIR /engine
COPY engine/Cargo.toml engine/Cargo.lock ./
COPY engine/src ./src
RUN --mount=type=secret,id=build_ca,required=false \
	if [ -s /run/secrets/build_ca ]; then export CARGO_HTTP_CAINFO=/run/secrets/build_ca; fi; \
	cargo build --release --locked --quiet && strip target/release/axiomrivet-engine

# ---------------------------------------------------------------------------------------------
# Lean, from its release archive, without mathlib. One stage per architecture: BuildKit builds
# only the one of the target platform.
FROM docker.io/library/node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS lean-base
ARG DEBIAN_SNAPSHOT
RUN rm -f /etc/apt/sources.list.d/debian.sources && \
	for suite in trixie trixie-updates; do \
		echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$DEBIAN_SNAPSHOT $suite main"; \
	done >/etc/apt/sources.list && \
	echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/$DEBIAN_SNAPSHOT trixie-security main" \
		>>/etc/apt/sources.list && \
	apt-get update -qq && apt-get install -y -qq --no-install-recommends zstd >/dev/null && \
	rm -rf /var/lib/apt/lists/*

FROM lean-base AS lean-amd64
ADD --checksum=sha256:2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb \
	https://github.com/leanprover/lean4/releases/download/v4.36.0/lean-4.36.0-linux.tar.zst /tmp/lean.tar.zst

FROM lean-base AS lean-arm64
ADD --checksum=sha256:35471998152191ef809418ce5bf61f8fc5f209e5e3be05b48bdc4949fdb3e726 \
	https://github.com/leanprover/lean4/releases/download/v4.36.0/lean-4.36.0-linux_aarch64.tar.zst /tmp/lean.tar.zst

# TARGETARCH is set by BuildKit in the global scope: amd64 or arm64.
FROM lean-${TARGETARCH} AS lean
# Only what a check runs: the lean binary, its shared libraries and the compiled core library
# (Init), which is all that the rules of lean/Check import. The Lean and Lake libraries, the
# static archives, the C compiler and the headers stay out of the image (2.9 GB less).
RUN mkdir -p /opt/lean-full /opt/lean/bin /opt/lean/lib/lean && \
	tar --zstd -xf /tmp/lean.tar.zst -C /opt/lean-full --strip-components=1 --no-same-owner && \
	cp /opt/lean-full/bin/lean /opt/lean/bin/ && \
	cp -r /opt/lean-full/lib/lean/*.so /opt/lean-full/lib/lean/Init /opt/lean-full/lib/lean/Init.* \
		/opt/lean/lib/lean/ && \
	rm -rf /opt/lean-full /tmp/lean.tar.zst && \
	/opt/lean/bin/lean --version

# ---------------------------------------------------------------------------------------------
# The embedding model of the hybrid search, file by file at its pinned revision, then made
# readable by the account the application runs as (a download is its owner's only).
FROM docker.io/library/node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS model
ADD --checksum=sha256:cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1 \
	https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/config.json \
	/models/Xenova/multilingual-e5-small/config.json
ADD --checksum=sha256:0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39 \
	https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/tokenizer.json \
	/models/Xenova/multilingual-e5-small/tokenizer.json
ADD --checksum=sha256:a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b \
	https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/tokenizer_config.json \
	/models/Xenova/multilingual-e5-small/tokenizer_config.json
ADD --checksum=sha256:4aa845c27760e06e9a686b9d8b5d440eae4b6612cd09e5b522b716d3941f77ff \
	https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/onnx/model.onnx \
	/models/Xenova/multilingual-e5-small/onnx/model.onnx
RUN chmod -R a+rX /models

# ---------------------------------------------------------------------------------------------
# The application: dependencies from pnpm-lock.yaml, then the production build.
FROM docker.io/library/node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build
ADD --checksum=sha256:bfcc1bcbad279b13a516c446a75b3c58b6904b45d57a1951411015e50b751a80 \
	https://registry.npmjs.org/pnpm/-/pnpm-10.33.0.tgz /tmp/pnpm.tgz
RUN mkdir -p /opt/pnpm && tar -xzf /tmp/pnpm.tgz -C /opt/pnpm --strip-components=1 --no-same-owner && \
	rm /tmp/pnpm.tgz && ln -s /opt/pnpm/bin/pnpm.cjs /usr/local/bin/pnpm
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=secret,id=build_ca,required=false \
	if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
	pnpm install --frozen-lockfile --reporter=silent
COPY . .
RUN pnpm build

# ---------------------------------------------------------------------------------------------
# What runs: Node, bubblewrap (each check of the engine and of Lean, and each rendering and OCR of
# a drawing zone, runs confined in it, see src/lib/checks/sandbox.server.ts; curl is what the
# sandbox tests show refused the network),
# Tesseract with its French and English data (the drawing around a remark, src/lib/ocr/), the
# build, the engine, Lean and the model. No compiler, no package manager cache, no secret.
FROM docker.io/library/node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS app
ARG DEBIAN_SNAPSHOT
RUN rm -f /etc/apt/sources.list.d/debian.sources && \
	for suite in trixie trixie-updates; do \
		echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$DEBIAN_SNAPSHOT $suite main"; \
	done >/etc/apt/sources.list && \
	echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/$DEBIAN_SNAPSHOT trixie-security main" \
		>>/etc/apt/sources.list && \
	apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap curl \
		tesseract-ocr tesseract-ocr-eng tesseract-ocr-fra >/dev/null && \
	rm -rf /var/lib/apt/lists/* && test -x /usr/bin/bwrap && test -x /usr/bin/prlimit && \
	tesseract --list-langs 2>/dev/null | grep -qx fra && tesseract --list-langs 2>/dev/null | grep -qx eng
COPY --from=build /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/bin/pnpm.cjs /usr/local/bin/pnpm
COPY --from=lean /opt/lean /opt/lean
COPY --from=model /models /opt/axiomrivet/models
COPY --from=build /app /app
COPY --from=engine /engine/target/release/axiomrivet-engine /app/engine/target/release/axiomrivet-engine
WORKDIR /app
# HOME is the container's private /tmp (a tmpfs): the root file system is read-only at run time.
ENV NODE_ENV=production \
	HOST=0.0.0.0 \
	HOME=/tmp \
	PATH=/opt/lean/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
	SEARCH_MODEL_DIR=/opt/axiomrivet/models \
	npm_config_update_notifier=false
# Never root at run time (deploy/compose.yml sets the account of the server's data).
USER node
EXPOSE 3000
CMD ["pnpm", "start", "--port", "3000"]
# Last, so that a new commit rebuilds only this layer when nothing else changed.
ARG AXR_REVISION=unknown
ENV AXR_REVISION=$AXR_REVISION
