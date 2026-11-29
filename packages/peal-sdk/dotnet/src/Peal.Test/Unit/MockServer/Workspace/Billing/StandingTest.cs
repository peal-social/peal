using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Workspace.Billing;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class StandingTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "account": {
                "billingWorkspaceId": "billingWorkspaceId",
                "billingWorkspaceName": "billingWorkspaceName",
                "id": "id",
                "otherWorkspaces": [
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  },
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  }
                ],
                "partner": true,
                "payer": true,
                "transfer": {
                  "expiresAt": "2024-01-15T09:30:00.000Z",
                  "offeredAt": "2024-01-15T09:30:00.000Z",
                  "offeredBy": "offeredBy",
                  "toUserId": "toUserId"
                },
                "workspaces": 1
              },
              "graceUntil": "2024-01-15T09:30:00.000Z",
              "mustReduce": true,
              "over": [
                {
                  "allowed": 1000000,
                  "limit": "channels",
                  "used": 1000000
                },
                {
                  "allowed": 1000000,
                  "limit": "channels",
                  "used": 1000000
                }
              ],
              "plan": "free",
              "planWithRoom": "starter",
              "scheduledPosts": 1
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/billing/standing")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Billing.StandingAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "account": {
                "billingWorkspaceId": "4f6c2a1e-8b3d-4e7a-9c21-5d0f3b8a6e14",
                "billingWorkspaceName": "Harbour Coffee",
                "id": "019a3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
                "otherWorkspaces": [
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  }
                ],
                "partner": false,
                "payer": true,
                "workspaces": 1
              },
              "mustReduce": false,
              "over": [
                {
                  "allowed": 1000000,
                  "limit": "channels",
                  "used": 1000000
                }
              ],
              "plan": "payAsYouGo",
              "scheduledPosts": 41
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/billing/standing")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Billing.StandingAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
