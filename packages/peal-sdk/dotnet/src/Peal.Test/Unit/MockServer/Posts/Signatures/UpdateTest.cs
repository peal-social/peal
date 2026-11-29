using NUnit.Framework;
using Peal;
using Peal.Posts;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts.Signatures;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "name": "x",
              "text": "x"
            }
            """;

        const string mockResponse = """
            {
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "isDefault": true,
              "name": "name",
              "scope": {
                "_tag": "workspace"
              },
              "text": "text"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/signatures/signatureId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Signatures.UpdateAsync(
            new UpdateSignaturesRequest
            {
                SignatureId = "signatureId",
                Body = new SignatureDetails
                {
                    IsDefault = null,
                    Name = "x",
                    Scope = null,
                    Text = "x",
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "isDefault": true,
              "name": "Shop footer",
              "scope": {
                "_tag": "workspace"
              },
              "text": "Harbour Coffee, 12 Quay Street. Open daily from 7am."
            }
            """;

        const string mockResponse = """
            {
              "createdAt": "2026-11-04T16:20:00.000Z",
              "id": "019a5b23-4c5d-7e6f-9a70-8b9c0d1e2f3a",
              "isDefault": true,
              "name": "Shop footer",
              "scope": {
                "_tag": "workspace"
              },
              "text": "Harbour Coffee, 12 Quay Street. Open daily from 7am."
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/signatures/signatureId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPut()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Signatures.UpdateAsync(
            new UpdateSignaturesRequest
            {
                SignatureId = "signatureId",
                Body = new SignatureDetails
                {
                    IsDefault = true,
                    Name = "Shop footer",
                    Scope = new SignatureScope(
                        new SignatureScope.Workspace(new SignatureScopeWorkspace())
                    ),
                    Text = "Harbour Coffee, 12 Quay Street. Open daily from 7am.",
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
