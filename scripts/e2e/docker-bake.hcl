# SPDX-License-Identifier: AGPL-3.0-only
# The end-to-end run's two images, built at once (e2e.yml): the production image, and the fixtures
# (compose.yaml beside this file). They share the Dockerfile's `build` stage, which Bake builds once
# (https://docs.docker.com/build/bake/introduction/). Each reads ci.yml's amd64 cache, and the
# fixtures their own; e2e.yml says when that one is written.
group "default" {
  targets = ["highsea", "fixtures"]
}

target "highsea" {
  context    = "."
  platforms  = ["linux/amd64"]
  tags       = ["highsea:ci"]
  cache-from = ["type=gha,scope=image-linux/amd64"]
}

target "fixtures" {
  context    = "."
  target     = "e2e-fixtures"
  platforms  = ["linux/amd64"]
  tags       = ["highsea-e2e-fixtures"]
  cache-from = ["type=gha,scope=image-linux/amd64", "type=gha,scope=e2e-fixtures"]
}
