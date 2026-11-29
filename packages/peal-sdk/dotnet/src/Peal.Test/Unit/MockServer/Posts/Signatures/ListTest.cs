using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts.Signatures;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class ListTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            [
              {
                "createdAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "isDefault": true,
                "name": "name",
                "scope": {
                  "_tag": "workspace"
                },
                "text": "text"
              },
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
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/signatures")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Signatures.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            [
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
            ]
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/signatures")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Signatures.ListAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
