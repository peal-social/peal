using NUnit.Framework;
using Peal.Partner_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner.Account;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {}
            """;

        const string mockResponse = """
            {
              "accentColor": "accentColor",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "logoUrl": "logoUrl",
              "name": "name",
              "returnOrigins": [
                "returnOrigins",
                "returnOrigins"
              ],
              "workspaceId": "workspaceId"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.UpdateAsync(
            new PartnerChange
            {
                AccentColor = null,
                LogoUrl = null,
                Name = null,
                ReturnOrigins = null,
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "accentColor": "#1D4ED8",
              "returnOrigins": [
                "https://app.example.com"
              ]
            }
            """;

        const string mockResponse = """
            {
              "accentColor": "#1D4ED8",
              "createdAt": "2026-10-01T08:00:00.000Z",
              "id": "019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b",
              "logoUrl": "https://assets.example.com/brightloop-logo.png",
              "name": "Brightloop",
              "returnOrigins": [
                "https://app.example.com"
              ],
              "workspaceId": "5e8a1c3f-7b2d-4e9a-b6c1-3f5d7e9a2b4c"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.UpdateAsync(
            new PartnerChange
            {
                AccentColor = "#1D4ED8",
                ReturnOrigins = new List<string>() { "https://app.example.com" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
